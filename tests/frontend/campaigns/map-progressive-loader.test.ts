/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { openMap, type MapFile, type MapState, type OpenedMap } from "@/features/campaigns/maps/progressive-loader"
import type { ProgressiveSource } from "@/features/campaigns/maps/map-source"
import { mapFiles } from "@/features/campaigns/maps/map-file-loader"
import { Rank, TableResources } from "@/features/campaigns/engine/resources"
import { planRegions } from "@/features/campaigns/maps/regions"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"

const file: MapFile = { width: 4096, height: 3000, image: "/a", thumbnail: "/a-mini" }
type Pending = { resolve: () => Promise<void>; reject: () => Promise<void>; img: HTMLImageElement }
let reads: Record<string, Pending[]>, blocks: { args: unknown[]; bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> }; settle: (ok?: boolean) => Promise<void> }[]
const flush = () => new Promise<void>((next) => setTimeout(next))
const read = (url: string, at = -1) => reads[url]!.at(at)!
const opening = { usable: vi.fn(), refined: vi.fn(), failed: vi.fn(), interrupted: vi.fn(), resumed: vi.fn(), recovered: vi.fn(), buffers: vi.fn(), end: vi.fn() }
const invalidate = vi.fn()

beforeEach(() => {
    vi.clearAllMocks()
    reads = {}
    blocks = []
    vi.stubGlobal("devicePixelRatio", 1)
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (this: HTMLImageElement) {
        const url = this.getAttribute("src")!,
            mini = url.endsWith("-mini")
        Object.defineProperties(this, { naturalWidth: { value: mini ? 512 : file.width }, naturalHeight: { value: mini ? 375 : file.height } })
        return new Promise<void>((resolve, reject) => {
            ;(reads[url] ??= []).push({ img: this, resolve: () => (resolve(), flush()), reject: () => (reject(new Error("decode")), flush()) })
        })
    })
    vi.stubGlobal("createImageBitmap", vi.fn((...args: unknown[]) => {
        const { resizeWidth: width, resizeHeight: height } = args[5] as ImageBitmapOptions & { resizeWidth: number; resizeHeight: number },
            bitmap = { width, height, close: vi.fn() }
        return new Promise((resolve, reject) => {
            blocks.push({ args, bitmap, settle: (ok = true) => (ok ? resolve(bitmap) : reject(new Error("bitmap")), flush()) })
        })
    }))
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

function open(patch: Partial<MapFile> = {}, options: { progressive?: boolean } = {}) {
    const states: MapState[] = [],
        table = new TableResources(() => ({ bytes: 64 * 1024 * 1024, concurrency: 4 })),
        scope = table.scope(Rank.seen),
        opened = { ...file, ...patch }
    let source!: ProgressiveSource
    const map: OpenedMap = openMap(
        opened,
        { progressive: true, plan: planRegions, engine: () => "classic", opening, invalidate, scope, files: mapFiles(opened, scope), report: (state, from) => (states.push(state), (source = from)), ...options },
    )
    /** Desenha com a câmera dada e devolve o que foi pintado: `[origem, x, y, largura, altura]` em pixels do mapa. */
    const paint = (zoom = 0.2, x = 0, y = 0) => {
        const drawn: { from: unknown; to: number[] }[] = []
        const ctx = { drawImage: (from: unknown, ...n: number[]) => drawn.push({ from, to: n.slice(-4) }) } as unknown as CanvasRenderingContext2D
        const frame: Frame = {
            camera: { x, y, zoom }, grid: initialGrid, tool: "move", pointer: { x: 0, y: 0 }, free: false, selected: false,
            view: { width: 800, height: 600 }, map: { width: file.width, height: file.height },
        }
        source.paint(ctx, frame)
        return drawn
    }
    return { map, states, paint, table, source: () => source }
}
/** Conclui toda região pedida, redesenhando como o Canvas faria. */
async function refine(paint: () => unknown) {
    for (let i = 0; i < 50; i++) {
        paint()
        const pending = blocks.splice(0)
        if (!pending.length) return
        for (const block of pending) await block.settle()
    }
    throw Error("não convergiu")
}

it("a miniatura já vale como mapa enquanto o original não chega, e a tela converge para a qualidade certa", async () => {
    const { states, paint } = open()
    expect(states).toEqual(["loading"])
    expect(paint()).toEqual([])
    await read("/a-mini").resolve()
    expect(states).toEqual(["loading", "preview"])
    expect(paint()).toEqual([{ from: read("/a-mini").img, to: [0, 0, 4096, 3000] }])
    expect(opening.usable).toHaveBeenCalled()
    expect(blocks).toHaveLength(0)

    await read("/a").resolve()
    expect(states.at(-1)).toBe("refining")
    // Até as regiões chegarem, a miniatura continua cobrindo tudo.
    expect(paint()[0]).toEqual({ from: read("/a-mini").img, to: [0, 0, 4096, 3000] })
    expect(opening.refined).not.toHaveBeenCalled()
    await refine(paint)
    expect(states.at(-1)).toBe("ready")
    const last = paint()
    expect(last.every(({ from }) => from !== read("/a-mini").img && from !== read("/a").img)).toBe(true)
    // A borda de fora também cai em pixel inteiro: sobra ou falta no máximo meio pixel da tela.
    const covered = last.reduce((sum, { to: [, , w, h] }) => sum + w * h, 0)
    expect(Math.abs(covered - 4096 * 3000)).toBeLessThan((4096 + 3000) * (0.5 / 0.2))
})
it("com o original antes, ele é desenhado direto e a miniatura atrasada é descartada", async () => {
    const { states, paint, source } = open()
    await read("/a").resolve()
    expect(states).toEqual(["loading", "refining"])
    expect(paint().every(({ from }) => from === read("/a").img)).toBe(true)
    await read("/a-mini").resolve()
    expect(states).not.toContain("preview")
    expect(source().image).toBe(read("/a").img)
})
it("aproximar com regiões em processamento descarta as obsoletas e não baixa o original de novo", async () => {
    const { paint, states } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    paint(0.1)
    const old = blocks.splice(0)
    expect(old.length).toBeGreaterThan(0)
    paint(0.45, -300, -200)
    for (const block of old) await block.settle()
    expect(old.every((b) => b.bitmap.close.mock.calls.length === 1)).toBe(true)
    await refine(() => paint(0.45, -300, -200))
    expect(states.at(-1)).toBe("ready")
    expect(reads["/a"]).toHaveLength(1)
})
it("no tamanho original, recorta o próprio arquivo, sem guardar cópia", async () => {
    const { paint, states } = open()
    await read("/a").resolve()
    const drawn = paint(1, -100, -100)
    expect(drawn).toHaveLength(1)
    expect(drawn[0].from).toBe(read("/a").img)
    expect(blocks).toHaveLength(0)
    expect(states.at(-1)).toBe("ready")
})
it("regiões vizinhas dividem a mesma borda, em pixel inteiro da tela", async () => {
    const { paint } = open()
    const draw = () => paint(0.2137, -31.7, 12.3)
    await read("/a").resolve()
    await refine(draw)
    const edges = draw().flatMap(({ to: [x, y, w, h] }) => [[x, x + w, -31.7], [y, y + h, 12.3]])
    for (const [from, to, offset] of edges) for (const at of [from, to]) expect(at * 0.2137 + offset).toBeCloseTo(Math.round(at * 0.2137 + offset), 6)
    const starts = new Set(draw().map(({ to: [x] }) => x.toFixed(6)))
    const inner = draw().map(({ to: [x, , w] }) => (x + w).toFixed(6)).filter((x) => Number(x) < 4000)
    expect(inner.every((x) => starts.has(x))).toBe(true)
})
it("depois de pronta, mudar a câmera refina sem voltar a anunciar carregamento", async () => {
    const { paint, states } = open()
    await read("/a").resolve()
    await refine(() => paint(0.2))
    const before = [...states]
    await refine(() => paint(0.4, -500, -300))
    expect(states).toEqual(before)
})

it("trocar de mapa descarta a resposta atrasada, inclusive voltando ao primeiro", async () => {
    const first = open()
    await read("/a-mini").resolve()
    first.map.destroy()
    expect(first.states.at(-1)).toBe("cancelled")
    const b = open({ image: "/b", thumbnail: "/b-mini" })
    b.map.destroy()
    const again = open()
    await read("/a", 0).resolve()
    await read("/b").resolve()
    expect(first.states).toEqual(["loading", "preview", "cancelled"])
    expect(first.paint()).toEqual([])
    expect(b.states).toEqual(["loading", "cancelled"])
    expect(again.states).toEqual(["loading"])
    await read("/a").resolve()
    expect(again.source().image).toBe(read("/a").img)
    expect(read("/a", 0).img.getAttribute("src")).toBeNull()
})
it("fechar no meio do processamento solta regiões prontas e pendentes", async () => {
    const { map, paint } = open()
    await read("/a").resolve()
    paint()
    const [ready, ...rest] = blocks.splice(0)
    await ready.settle()
    map.destroy()
    for (const block of rest) await block.settle()
    expect([ready, ...rest].every((b) => b.bitmap.close.mock.calls.length === 1)).toBe(true)
    expect(opening.end).toHaveBeenCalledOnce()
})

it("região que o navegador não prepara volta ao desenho do original", async () => {
    const { paint, states } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    paint()
    invalidate.mockClear()
    await blocks.splice(0)[0].settle(false)
    expect(invalidate).toHaveBeenCalled()
    const drawn = paint()
    expect(opening.recovered).toHaveBeenCalledOnce()
    expect(drawn.map(({ from }) => from)).toEqual([read("/a").img])
    expect(states.at(-1)).toBe("ready")
})
it.each([["outro zoom", 0.45], ["o tamanho original", 1]])("falha de uma região do zoom anterior, já em %s, não desliga o refinamento", async (_, zoom) => {
    const { paint, states } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    paint(0.1)
    const old = blocks.splice(0)
    expect(old.length).toBeGreaterThan(0)
    paint(zoom, -300, -200)
    for (const block of old) await block.settle(false)
    expect(opening.recovered).not.toHaveBeenCalled()
    // Ao afastar de novo, as regiões voltam a ser preparadas.
    await refine(() => paint(0.1))
    expect(paint(0.1).every(({ from }) => from !== read("/a").img && from !== read("/a-mini").img)).toBe(true)
    expect(states.at(-1)).toBe("ready")
})
it.each([["outro zoom", 0.45], ["o tamanho original", 1]])("a falha que chega depois do zoom para %s, mas antes do quadro dele, também não desliga o refinamento", async (_, zoom) => {
    const { paint } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    paint(0.1)
    for (const block of blocks.splice(0)) await block.settle(false)
    paint(zoom, -300, -200)
    expect(opening.recovered).not.toHaveBeenCalled()
    await refine(() => paint(0.1))
    expect(paint(0.1).every(({ from }) => from !== read("/a").img && from !== read("/a-mini").img)).toBe(true)
})
it("sem createImageBitmap, ou com arquivo de outro tamanho, nem tenta preparar regiões", async () => {
    vi.stubGlobal("createImageBitmap", undefined)
    const { paint, states } = open()
    await read("/a").resolve()
    expect(paint().map(({ from }) => from)).toEqual([read("/a").img])
    expect(states.at(-1)).toBe("ready")
})
it("miniatura com falha não atrapalha o original", async () => {
    const { states } = open()
    await read("/a-mini").reject()
    expect(states).toEqual(["loading"])
    await read("/a").resolve()
    expect(states.at(-1)).toBe("refining")
})
it("original com falha mantém a miniatura, e tentar de novo não a tira da tela", async () => {
    const { map, states, paint } = open()
    await read("/a-mini").resolve()
    await read("/a").reject()
    expect(states.at(-1)).toBe("degraded")
    expect(paint()).toHaveLength(1)
    map.retry()
    expect(states.at(-1)).toBe("preview")
    expect(reads["/a-mini"]).toHaveLength(1)
    await read("/a").resolve()
    await refine(paint)
    expect(states.at(-1)).toBe("ready")
})
it.each([["/a", "/a-mini"], ["/a-mini", "/a"]])("só falha quando nada abre: %s, depois %s", async (one, two) => {
    const { states } = open()
    await read(one).reject()
    expect(states).toEqual(["loading"])
    await read(two).reject()
    expect(states).toEqual(["loading", "failed"])
    expect(opening.failed).toHaveBeenCalledOnce()
})
it("original com falha antes da miniatura: ela aparece, já com o aviso de qualidade", async () => {
    const { states } = open()
    await read("/a").reject()
    await read("/a-mini").resolve()
    expect(states).toEqual(["loading", "degraded"])
    expect(opening.interrupted).toHaveBeenCalledOnce()
    expect(opening.failed).not.toHaveBeenCalled()
})
it("no clássico, espera o original inteiro, sem miniatura nem regiões", async () => {
    const { states, paint } = open({}, { progressive: false })
    expect(reads["/a-mini"]).toBeUndefined()
    await read("/a").resolve()
    expect(states).toEqual(["loading", "ready"])
    expect(paint()).toEqual([{ from: read("/a").img, to: [0, 0, 4096, 3000] }])
    expect(blocks).toHaveLength(0)
    expect(opening.refined).toHaveBeenCalledOnce()
})
it("quando a memória volta, prepara regiões de novo e mantém o desenho direto até elas ficarem prontas", async () => {
    const { paint, table, states } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    paint()
    // Sem nada dispensável a soltar, a recusa reduz o orçamento na hora.
    for (const block of blocks.splice(0)) await block.settle(false)
    expect(table.budget.level()).toBe(1)
    paint()
    paint()
    expect(blocks).toHaveLength(0)
    invalidate.mockClear()
    table.budget.reset()
    expect(invalidate).toHaveBeenCalled()
    const waiting = paint()
    expect(blocks.length).toBeGreaterThan(0)
    expect(waiting.length).toBeGreaterThan(0)
    expect(waiting.every(({ from }) => from === read("/a").img)).toBe(true)
    await refine(paint)
    expect(paint().some(({ from }) => from === read("/a").img)).toBe(false)
    expect(states.at(-1)).toBe("ready")
})
it("depois de três recusas passageiras, a volta da memória ainda prepara as regiões", async () => {
    const { paint, table } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    for (let i = 0; i < 3; i++) {
        vi.spyOn(performance, "now").mockReturnValue(1e6 * (i + 1))
        paint()
        expect(blocks.length).toBeGreaterThan(0)
        for (const block of blocks.splice(0)) await block.settle(false)
        expect(paint().map(({ from }) => from)).toEqual([read("/a").img])
        expect(blocks).toHaveLength(0)
        table.budget.reset()
    }
    await refine(paint)
    expect(paint().some(({ from }) => from === read("/a").img)).toBe(false)
})
it("sem redução do orçamento, a espera dobra a cada recusa seguida, até quatro minutos", async () => {
    const { map, paint, table } = open()
    await read("/a-mini").resolve()
    await read("/a").resolve()
    // Outro mapa cede memória a cada recusa: o orçamento não cai e não avisa volta nenhuma.
    vi.spyOn(table, "strain").mockImplementation(() => {})
    const timeout = vi.spyOn(globalThis, "setTimeout"),
        waits: number[] = []
    for (let i = 0; i < 5; i++) {
        paint()
        expect(blocks.length).toBeGreaterThan(0)
        for (const block of blocks.splice(0)) await block.settle(false)
        timeout.mockClear()
        paint()
        const [again, ms] = timeout.mock.calls.find(([, wait]) => (wait ?? 0) >= 1000)!
        waits.push(ms!)
        ;(again as () => void)()
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 240_000])
    await refine(paint)
    expect(paint().some(({ from }) => from === read("/a").img)).toBe(false)
    map.destroy()
})
it("um navegador que ignora o tamanho pedido não é tentado de novo", async () => {
    const { paint, table } = open()
    await read("/a").resolve()
    paint()
    const [block, ...others] = blocks.splice(0)
    block.bitmap.width++
    await block.settle()
    for (const other of others) await other.settle()
    paint()
    table.strain("context")
    table.budget.reset()
    paint()
    expect(blocks).toHaveLength(0)
})
it.each([["por etapas", true], ["no clássico", false]])("o original que chega com a janela recolhida não fica guardado, e é lido na volta: %s", async (_, progressive) => {
    const { map, paint, table, states, source } = open({}, { progressive })
    const before = table.usage.snapshot().estimated
    map.rest(true)
    await read("/a").resolve()
    expect(source().detailed).toBe(false)
    expect(table.usage.snapshot().estimated).toBe(before)
    expect(states).toEqual(progressive ? ["loading"] : ["loading", "loading"])
    expect(read("/a", 0).img.hasAttribute("src")).toBe(false)
    map.wake()
    map.wake()
    expect(reads["/a"]).toHaveLength(2)
    invalidate.mockClear()
    await read("/a").resolve()
    expect(invalidate).toHaveBeenCalled()
    await refine(paint)
    expect(states.at(-1)).toBe("ready")
})
it.each([["por etapas", true], ["no clássico", false]])("fechar com a janela recolhida não deixa nada para a volta: %s", async (_, progressive) => {
    const { map } = open({}, { progressive })
    map.rest(true)
    map.destroy()
    map.wake()
    expect(reads["/a"]).toHaveLength(1)
})
it.each([["por etapas", true], ["no clássico", false]])("fora da tela, o original sai da memória e é lido de novo ao voltar: %s", async (_, progressive) => {
    const { map, paint, table, states } = open({}, { progressive })
    if (progressive) await read("/a-mini").resolve()
    await read("/a").resolve()
    await refine(paint)
    const before = table.usage.snapshot().estimated,
        old = read("/a").img
    map.rest(false)
    expect(old.getAttribute("src")).toBe("/a")
    map.rest(true)
    map.rest(true)
    expect(old.hasAttribute("src")).toBe(false)
    expect(table.usage.snapshot().estimated).toBe(before - file.width * file.height * 4)
    expect(reads["/a"]).toHaveLength(1)
    paint()
    paint()
    expect(reads["/a"]).toHaveLength(2)
    expect(states.at(-1)).toBe(progressive ? "preview" : "loading")
    await read("/a").resolve()
    await refine(paint)
    expect(states.at(-1)).toBe("ready")
    expect(table.usage.snapshot().estimated).toBe(before)
})

it("a região que chega pede só o trecho dela, e a que não serve mais só faz a fila andar", async () => {
    const { paint } = open()
    await read("/a").resolve()
    // O arquivo inteiro troca o fundo todo.
    expect(invalidate).toHaveBeenLastCalledWith({ surface: "back" })
    paint()
    const [first, late] = blocks.splice(0)
    invalidate.mockClear()
    await first.settle()
    const [, x, y, width, height] = first.args
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ surface: "back", boxes: [[x, y, width, height]] })
    paint(0.45, -300, -200)
    invalidate.mockClear()
    await late.settle()
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ surface: "back", boxes: [] })
})
