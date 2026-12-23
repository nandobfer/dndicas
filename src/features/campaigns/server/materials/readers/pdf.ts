import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import type { Heading, OutlineItem } from "../../../materials/structure"
import { cleanText } from "../../../materials/text"
import { ReaderError, type Opened, type ReadUnit } from "./types"

type Lib = typeof import("pdfjs-dist")
type Item = { str: string; transform: number[]; height: number; hasEOL: boolean }

/** Texto abaixo disto, com uma figura ocupando meia página, é uma página digitalizada. */
const SCAN_CHARS = 200
/** Até aqui, uma figura grande ao lado do texto ganha uma descrição da IA. */
const FIGURE_CHARS = 1200
const SCAN_COVER = 0.5
/** Traços suficientes para ser um desenho, não uma régua ou moldura. */
const DRAWING_PATHS = 40
/** Maior lado da página desenhada para a IA. */
const RENDER_SIZE = 1800

/** PDF aberto. Uma página por vez na memória; o desenho usa o `@napi-rs/canvas` que o próprio pdfjs carrega. */
export class PdfReader {
    private constructor(
        private readonly lib: Lib,
        private readonly doc: PDFDocumentProxy,
        private readonly labels: string[] | null,
    ) {}

    static async open(file: string): Promise<{ reader: PdfReader; opened: Opened }> {
        const lib = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Lib
        // Sem estes arquivos a página sai em branco: a imagem de produção não tem fontes instaladas.
        const assets = join(process.cwd(), "node_modules", "pdfjs-dist")
        let doc: PDFDocumentProxy
        try {
            doc = await lib.getDocument({
                data: new Uint8Array(await readFile(file)),
                isEvalSupported: false,
                enableXfa: false,
                useSystemFonts: false,
                maxImageSize: MATERIAL_LIMITS.imagePixels,
                verbosity: 0,
                standardFontDataUrl: join(assets, "standard_fonts") + "/",
                cMapUrl: join(assets, "cmaps") + "/",
                cMapPacked: true,
                wasmUrl: join(assets, "wasm") + "/",
                iccUrl: join(assets, "iccs") + "/",
            }).promise
        } catch (error) {
            throw new ReaderError((error as Error)?.name === "PasswordException" ? "password" : "corrupted")
        }
        if (doc.numPages > MATERIAL_LIMITS.pdfPages) {
            await doc.destroy()
            throw new ReaderError("too-long")
        }
        const labels = await doc.getPageLabels().catch(() => null)
        // Rótulos iguais à posição não dizem nada sobre a numeração impressa.
        const reader = new PdfReader(lib, doc, labels?.some((label, i) => label && label !== String(i + 1)) ? labels : null)
        const info = (await doc.getMetadata().catch(() => null))?.info as { Title?: unknown } | undefined
        return { reader, opened: { total: doc.numPages, title: typeof info?.Title === "string" ? info.Title.trim() || null : null, outline: await reader.outline() } }
    }

    private async outline(): Promise<OutlineItem[]> {
        type Node = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number]
        const out: OutlineItem[] = []
        const walk = async (nodes: Node[], level: number) => {
            for (const node of nodes) {
                if (out.length >= 1000) return
                const dest = typeof node.dest === "string" ? await this.doc.getDestination(node.dest).catch(() => null) : node.dest
                const page = dest?.[0]
                const index = typeof page === "number" ? page : page ? await this.doc.getPageIndex(page).catch(() => -1) : -1
                const title = cleanText(node.title ?? "").replace(/\n/g, " ").slice(0, 160)
                if (title && index >= 0) out.push({ title, level, part: index + 1 })
                if (node.items?.length && level < 4) await walk(node.items as Node[], level + 1)
            }
        }
        await walk((await this.doc.getOutline().catch(() => null)) ?? [], 1)
        return out
    }

    async read(from: number, to: number): Promise<ReadUnit[]> {
        const out: ReadUnit[] = []
        for (let n = from; n <= Math.min(to, this.doc.numPages); n++) {
            const page = await this.doc.getPage(n)
            try {
                out.push(await this.page(page, n))
            } finally {
                page.cleanup()
            }
        }
        return out
    }

    private async page(page: PDFPageProxy, n: number): Promise<ReadUnit> {
        const items = (await page.getTextContent()).items.filter((item): item is typeof item & Item => "str" in item)
        const { text, headings, cut } = layout(items)
        const printed = this.labels?.[n - 1]
        const unit: ReadUnit = { kind: "page", label: `Página ${n}`, text, headings, ...(cut ? { cut } : {}), ...(printed ? { printed } : {}) }
        if (text.length >= FIGURE_CHARS) return unit
        const { cover, paths } = await this.figures(page)
        const scanned = text.length < SCAN_CHARS && (cover >= SCAN_COVER || (paths >= DRAWING_PATHS && text.length < 40))
        if (scanned) return { ...unit, need: "ocr" }
        return cover >= SCAN_COVER ? { ...unit, need: "vision" } : unit
    }

    /** Quanto da página é imagem e quantos traços ela tem. */
    private async figures(page: PDFPageProxy) {
        const { OPS } = this.lib
        const { fnArray, argsArray } = await page.getOperatorList()
        const [x0, y0, x1, y1] = page.view as [number, number, number, number]
        const area = Math.abs((x1 - x0) * (y1 - y0)) || 1
        const stack: number[][] = []
        let ctm = [1, 0, 0, 1, 0, 0]
        let cover = 0
        let paths = 0
        const apply = (m: number[]) => {
            const [a, b, c, d, e, f] = ctm as [number, number, number, number, number, number]
            const [g, h, i, j, k, l] = m as [number, number, number, number, number, number]
            ctm = [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f]
        }
        const image = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject])
        for (let i = 0; i < fnArray.length; i++) {
            const op = fnArray[i]!
            if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
                stack.push(ctm)
                if (op === OPS.paintFormXObjectBegin && argsArray[i]?.[0]) apply(Array.from(argsArray[i][0] as ArrayLike<number>))
            } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm
            else if (op === OPS.transform) apply(argsArray[i] as number[])
            else if (image.has(op)) cover += Math.abs(ctm[0]! * ctm[3]! - ctm[1]! * ctm[2]!) / area
            else if (op === OPS.constructPath) paths++
        }
        return { cover, paths }
    }

    /** Página, ou só um trecho dela, desenhada em PNG. */
    async render(n: number, area = { x: 0, y: 0, w: 1, h: 1 }, side = RENDER_SIZE): Promise<Uint8Array> {
        const page = await this.doc.getPage(n)
        try {
            const natural = page.getViewport({ scale: 1 })
            const [width, height] = [natural.width * area.w, natural.height * area.h]
            const scale = Math.min(side > RENDER_SIZE ? 12 : 4, side / Math.max(width, height))
            const viewport = page.getViewport({ scale, offsetX: -area.x * natural.width * scale, offsetY: -area.y * natural.height * scale })
            type Drawn = { canvas: HTMLCanvasElement & { toBuffer(type: string): Buffer; width: number; height: number }; context: CanvasRenderingContext2D }
            const factory = this.doc.canvasFactory as { create(width: number, height: number): Drawn; destroy(drawn: Drawn): void }
            const drawn = factory.create(Math.ceil(width * scale), Math.ceil(height * scale))
            try {
                drawn.context.fillStyle = "#fff"
                drawn.context.fillRect(0, 0, drawn.canvas.width, drawn.canvas.height)
                await page.render({ canvas: drawn.canvas, canvasContext: drawn.context, viewport }).promise
                return new Uint8Array(drawn.canvas.toBuffer("image/png"))
            } finally {
                factory.destroy(drawn)
            }
        } finally {
            page.cleanup()
        }
    }

    async close() {
        await this.doc.destroy()
    }
}

/** Linhas na ordem do arquivo, com quebra quando a altura muda, e os títulos pelo tamanho da fonte. */
function layout(items: readonly Item[]): { text: string; headings: Heading[]; cut: number } {
    type Line = { text: string; size: number; y: number; end: number }
    const lines: Line[] = []
    let line: Line | null = null
    for (const item of items) {
        const size = Math.hypot(item.transform[2]!, item.transform[3]!) || item.height
        const [x, y] = [item.transform[4]!, item.transform[5]!]
        if (line && item.str.trim() && Math.abs(y - line.y) > Math.max(size, line.size) * 0.6) {
            lines.push(line)
            line = null
        }
        if (!line) line = { text: "", size: 0, y, end: x }
        if (item.str) {
            // Palavras coladas: o arquivo deixou só um vão entre elas.
            if (line.text && !/\s$/.test(line.text) && !/^\s/.test(item.str) && x - line.end > size * 0.2) line.text += " "
            line.text += item.str
            if (item.str.trim()) line.size = Math.max(line.size, size)
            line.end = x + ((item as Item & { width?: number }).width ?? 0)
        }
        if (item.hasEOL) {
            lines.push(line)
            line = null
        }
    }
    if (line) lines.push(line)
    const weights = new Map<number, number>()
    for (const { text, size } of lines) weights.set(Math.round(size * 2) / 2, (weights.get(Math.round(size * 2) / 2) ?? 0) + text.length)
    const body = [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
    let text = ""
    const headings: (Heading & { start: number })[] = []
    for (const { text: raw, size } of lines) {
        const value = cleanText(raw)
        if (!value) continue
        const start = text ? text.length + 1 : 0
        text += (text ? "\n" : "") + value
        const ratio = body ? size / body : 1
        if (ratio < 1.25 || value.length > 90 || !/\p{L}{2}/u.test(value)) continue
        const last = headings.at(-1)
        const level = ratio >= 1.7 ? 1 : 2
        // Título em duas linhas.
        if (last && last.level === level && last.start + last.title.length + 1 === start) last.title = `${last.title} ${value}`.slice(0, 160)
        else headings.push({ title: value, level, start })
    }
    // A página é indivisível: o que passa do teto fica de fora, e a tela mostra quanto.
    const max = MATERIAL_LIMITS.partChars
    return { text: text.slice(0, max), headings: headings.filter(({ start }) => start < max).slice(0, 20), cut: Math.max(0, text.length - max) }
}
