import sharp from "sharp"
import { resolveBlockingSegments, at, span, wallsOf } from "../../barriers/geometry"
import type { Segment } from "../../barriers/schema"
import type { Draft, Feature } from "../../battlemaps/schema"
import { isOpen } from "../../battlemaps/environment"
import { BUILT, occupancy, ROCK } from "../../battlemaps/open-plan"
import { frame } from "../../battlemaps/geometry"
import { gridToWorld } from "../../maps/geometry"
import { gptImageSizes, type CampaignRatio } from "@/lib/ai/providers"

export function dimensions(ratio: CampaignRatio) {
    const [w, h] = ratio.split(":").map(Number),
        k = Math.floor(1536 / Math.max(w, h))
    const [width, height] = (gptImageSizes[ratio as keyof typeof gptImageSizes] ?? `${w * k}x${h * k}`).split("x").map(Number)
    return { width, height }
}
export function bestRatio(d: Draft, ratios: CampaignRatio[]) {
    const score = (s: string) => {
        const [a, b] = s.split(":").map(Number)
        return Math.abs(Math.log((a * d.height) / (b * d.width)))
    }
    return [...ratios].sort((a, b) => score(a) - score(b))[0]
}
const FEATURES: Record<Feature["kind"], string> = { object: "#8a5a2b", vegetation: "#3f6b35", water: "#4f86a8", slope: "#a39a62" }
/** A referência é desenhada em milésimos de célula. O pedido da arte parte dos mesmos números. */
export const DRAWN_STEP = 0.001
export const drawn = (n: number) => +n.toFixed(3)
/** Terreno até a borda, caminhos, elementos e sólidos: a planta aberta não tem fundo escuro fora das salas. */
function terrain(d: Draft) {
    const plan = d.current.plan!,
        { columns, rows } = d.settings,
        cell = occupancy(plan, columns, rows),
        f = drawn
    const blocks: string[] = []
    for (let y = 0; cell && y < rows; y++)
        for (let x = 0; x < columns; x++) {
            const value = cell(x, y)
            if (value === BUILT || value === ROCK) blocks.push(`<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${value === ROCK ? "#77736c" : "#6b4a3a"}"/>`)
        }
    return [
        ...(plan.paths ?? []).map((path) => `<polyline points="${path.points.map((p) => `${f(p.x)},${f(p.y)}`).join(" ")}" stroke="#c39a5f" stroke-width="${f(path.width)}" stroke-linejoin="round" fill="none"/>`),
        ...(plan.features ?? []).map((row) => `<rect x="${f(row.x)}" y="${f(row.y)}" width="${f(row.w)}" height="${f(row.h)}" rx="${row.kind === "object" ? 0 : f(Math.min(row.w, row.h) / 2)}" fill="${FEATURES[row.kind]}"/>`),
        ...blocks,
    ].join("")
}
/** Rochedo não é alvenaria: a parede dele existe na mesa, mas não é desenhada como estrutura. */
function masonry(d: Draft) {
    const { plan } = d.current,
        cell = plan && isOpen(plan.environment) ? occupancy(plan, d.settings.columns, d.settings.rows) : null
    return ({ a, b }: Segment) => {
        const size = Math.hypot(b.x - a.x, b.y - a.y)
        if (!cell || !size) return true
        const sides = [0.25, -0.25].map((k) => cell(Math.floor((a.x + b.x) / 2 / d.grid.size - ((b.y - a.y) / size) * k), Math.floor((a.y + b.y) / 2 / d.grid.size + ((b.x - a.x) / size) * k)))
        return !sides.includes(ROCK) || sides.some((v) => v >= 0 || v === BUILT)
    }
}
export async function reference(d: Draft, ratio?: CampaignRatio) {
    const { columns, rows } = d.settings,
        { width, height } = ratio ? dimensions(ratio) : d,
        box = frame(columns, rows, { width, height })
    const g = d.current.graph,
        segments = resolveBlockingSegments({ ...g, doors: g.doors.map((o) => ({ ...o, open: !o.secret, locked: false })) }).filter(masonry(d)),
        open = isOpen(d.current.plan?.environment)
    const floors =
        (open ? terrain(d) : "") +
        (d.current.plan?.rooms.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#c4bba6"/>`).join("") ?? "")
    const lines = segments
        .map(({ a, b }) => `M${a.x / d.grid.size} ${a.y / d.grid.size}L${b.x / d.grid.size} ${b.y / d.grid.size}`)
        .join(" ")
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${open ? "#7f9a5b" : "#3d3936"}"/><g transform="translate(${box.left} ${box.top}) scale(${box.size})">${floors}<path d="${lines}" stroke="#171413" stroke-width="0.26" stroke-linecap="square" fill="none"/></g></svg>`
    return sharp(Buffer.from(svg)).png().toBuffer()
}
export async function normalize(d: Draft, ratio: CampaignRatio, bytes: Buffer) {
    const img = sharp(bytes, { limitInputPixels: 32000000 }).autoOrient(),
        { width, height } = (await img.metadata()).autoOrient
    const expected = dimensions(ratio)
    if (Math.abs((width * expected.height) / (height * expected.width) - 1) > 0.025) throw Error("Proporção inesperada")
    const { left, top, width: w, height: h } = frame(d.settings.columns, d.settings.rows, { width, height })
    const cropped = img.extract({ left, top, width: w, height: h }).resize(d.width, d.height)
    const input = d.settings.controlled ? structure(d) : null
    if (input) cropped.composite([{ input }])
    return cropped.webp({ quality: 94 }).toBuffer()
}

/** Mascara a arquitetura sobre a textura. Portas secretas usam o mesmo traço da parede. */
function structure(d: Draft) {
    const g = d.current.graph,
        lines = wallsOf(g),
        size = d.grid.size
    const path = (segments: Segment[]) => segments.map(({ a, b }) => `M${a.x} ${a.y}L${b.x} ${b.y}`).join(" ")
    const walls = path(resolveBlockingSegments({ ...g, doors: g.doors.map((o) => ({ ...o, locked: false, open: !o.secret })) }).filter(masonry(d)))
    const doors = path(g.doors.filter((o) => !o.secret).map((o) => span(lines.get(o.wall)!, o)))
    const gaps = path(
        (d.current.plan?.openings ?? [])
            .filter((o) => ["entry", "passage"].includes(o.kind))
            .map((o) => ({
                a: gridToWorld(d.grid, o),
                b: gridToWorld(d.grid, { x: o.x + (o.axis === "x" ? o.width : 0), y: o.y + (o.axis === "y" ? o.width : 0) }),
            })),
    )
    if (!walls && !doors) return null
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${d.width}" height="${d.height}" fill="none">
        <path d="${doors} ${gaps}" stroke="#ad9777" stroke-width="${size * 0.52}"/>
        <path d="${walls}" stroke="#191713" stroke-width="${size * 0.33}" stroke-linecap="square"/>
        <path d="${walls}" stroke="#6a6358" stroke-width="${size * 0.22}" stroke-linecap="square"/>
    </svg>`)
}
export async function inspectImage(bytes: Buffer, d: Draft) {
    const data = await sharp(bytes)
        .autoOrient()
        .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .flatten()
        .png()
        .toBuffer()
    const {
        data: p,
        info: { width, height },
    } = await sharp(data).greyscale().raw().toBuffer({ resolveWithObject: true })
    const sample = (x: number, y: number) =>
        p[
            Math.max(0, Math.min(height - 1, Math.round((y * height) / d.height))) * width +
                Math.max(0, Math.min(width - 1, Math.round((x * width) / d.width)))
        ]
    function contrast(s: Segment) {
        let sum = 0
        for (let i = 1; i <= 9; i++) {
            const { x, y } = at(s, i / 10),
                r = d.grid.size * 0.24,
                values = [sample(x, y), sample(x + r, y), sample(x - r, y), sample(x, y + r), sample(x, y - r)]
            sum += Math.max(...values) - Math.min(...values)
        }
        return sum > 180
    }
    const tiles: { label: string; image: Buffer }[] = []
    if (d.upload && Math.max(d.width, d.height) > 3072) {
        // Um único despacho. Os recortes se sobrepõem no centro; a resposta usa o quadro completo.
        const width = Math.ceil(d.width * 0.55),
            height = Math.ceil(d.height * 0.55)
        for (const top of [0, d.height - height])
            for (const left of [0, d.width - width]) {
                const image = await sharp(bytes)
                    .autoOrient()
                    .extract({ left, top, width, height })
                    .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
                    .jpeg({ quality: 90 })
                    .toBuffer()
                const bounds = [left / d.width, top / d.height, (left + width) / d.width, (top + height) / d.height].map(
                    (x) => +(1000 * x).toFixed(3),
                )
                tiles.push({
                    label: `Detalhe [x1,y1,x2,y2]=[${bounds}]. Responda no sistema global da primeira imagem, sem repetir segmentos.`,
                    image,
                })
            }
    }
    return { data, contrast, tiles }
}
