import sharp from "sharp"
import { resolveBlockingSegments, resolveSightSegments, at, span, wallKind, wallsOf } from "../../barriers/geometry"
import type { Segment } from "../../barriers/schema"
import type { Draft } from "../../battlemaps/schema"
import { isFree, type FreePlan, type Outline } from "../../battlemaps/plan-v2"
import { regions } from "../../battlemaps/contours"
import { barrierLines, gapsOf, masonryOf, pathRings, ringsOf, type FeatureKind } from "../../battlemaps/terrain"
import { isOpen } from "../../battlemaps/environment"
import { BUILT, occupancy, ROCK } from "../../battlemaps/open-plan"
import { frame } from "../../battlemaps/geometry"
import { gridToWorld, worldToGrid } from "../../maps/geometry"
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
const FEATURES: Record<FeatureKind, string> = { object: "#8a5a2b", vegetation: "#3f6b35", water: "#4f86a8", slope: "#a39a62", chasm: "#0d0c0e", rune: "#8f7bd1" }
const SOLIDS: Record<FreePlan["solids"][number]["kind"], string> = { rock: "#77736c", building: "#6b4a3a", pillar: "#5d574f", wall: "#4a443d" }
/** A referência é desenhada em milésimos de célula. O pedido da arte parte dos mesmos números. */
export const DRAWN_STEP = 0.001
export const drawn = (n: number) => +n.toFixed(3)
/** Terreno até a borda, caminhos, elementos e sólidos: a planta aberta não tem fundo escuro fora das salas. */
function terrain(d: Draft) {
    const plan = d.current.plan!
    if (isFree(plan)) return ""
    const { columns, rows } = d.settings,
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
/** As formas reais da planta por contornos, na ordem em que a mesa as lê: um caminho abre passagem e a rocha come o piso. */
function shapes(plan: FreePlan, columns: number, rows: number) {
    const line = (points: { x: number; y: number }[]) => points.map((p, i) => `${i ? "L" : "M"}${drawn(p.x)} ${drawn(p.y)}`).join("")
    const fill = (rings: ReturnType<typeof ringsOf>, color: string) => `<path d="${rings.map((ring) => line(ring) + "Z").join("")}" fill="${color}"/>`
    const list = (rows: Outline[], color: string) => rows.map((row) => fill(ringsOf(row), color)).join("")
    const { sills } = regions(plan, columns, rows)
    const building = plan.solids.filter((row) => row.kind === "building"),
        blocks = plan.solids.filter((row) => row.kind !== "building")
    const over = [
        // Um caminho por cima do abismo é ponte.
        ...plan.features.filter((row) => row.kind === "chasm").map((row) => fill(ringsOf(row), FEATURES.chasm)),
        ...plan.paths.map((row) => fill(pathRings(row), "#c39a5f")),
        ...plan.features.filter((row) => row.kind !== "chasm").map((row) => (row.kind === "rune" ? `<path d="${ringsOf(row).map((ring) => line(ring) + "Z").join("")}" fill="none" stroke="${FEATURES.rune}" stroke-width="0.12"/>` : fill(ringsOf(row), FEATURES[row.kind]))),
        ...plan.accesses.filter((row) => row.kind === "stairs" || row.kind === "hatch").map((row) => `<rect x="${drawn(row.x - 0.5)}" y="${drawn(row.y - 0.5)}" width="1" height="1" fill="#8d8371"/><path d="M${drawn(row.x - 0.5)} ${drawn(row.y)}h1M${drawn(row.x - 0.5)} ${drawn(row.y - 0.25)}h1M${drawn(row.x - 0.5)} ${drawn(row.y + 0.25)}h1" stroke="#4a443d" stroke-width="0.06"/>`),
    ].join("")
    // Em lugar fechado, nada aparece sobre a rocha maciça.
    const clip = isOpen(plan.environment) ? "" : ` clip-path="url(#piso)"`
    return (
        (clip ? `<clipPath id="piso"><path d="${[...plan.floors.flatMap(ringsOf), ...sills].map((ring) => line(ring) + "Z").join("")}"/></clipPath>` : "") +
        list(building, SOLIDS.building) +
        list(plan.floors, "#c4bba6") +
        sills.map((ring) => fill([ring], "#c4bba6")).join("") +
        blocks.map((row) => fill(ringsOf(row), SOLIDS[row.kind])).join("") +
        `<g${clip}>${over}</g>` +
        plan.barriers.map((row) => `<path d="${barrierLines(row).map(({ a, b }) => line([a, b])).join("")}" stroke="#7fd0e8" stroke-width="0.14" stroke-linecap="round" fill="none"/>`).join("")
    )
}
/** Rochedo não é alvenaria: a parede dele existe na mesa, mas não é desenhada como estrutura. */
function masonry(d: Draft) {
    const { plan } = d.current
    if (isFree(plan)) {
        const drawnAsWall = masonryOf(plan, d.settings.columns, d.settings.rows)
        return ({ a, b }: Segment) => drawnAsWall({ a: worldToGrid(d.grid, a), b: worldToGrid(d.grid, b) })
    }
    const cell = plan && isOpen(plan.environment) ? occupancy(plan, d.settings.columns, d.settings.rows) : null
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
        // O contorno do telhado entra na referência: é ele que diz à arte onde fica a construção.
        segments = resolveBlockingSegments({ ...g, walls: g.walls.filter((w) => wallKind(w) !== "edge"), doors: g.doors.map((o) => ({ ...o, open: !o.secret, locked: false })) }).filter(masonry(d)),
        open = isOpen(d.current.plan?.environment)
    const floors =
        (isFree(d.current.plan) ? shapes(d.current.plan, columns, rows) : open ? terrain(d) : "") +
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

/** Mascara a arquitetura sobre a textura. Portas secretas usam o mesmo traço da parede. Telhado não tem alvenaria à vista: fica só a arte. */
function structure(d: Draft) {
    const g = d.current.graph,
        lines = wallsOf(g),
        size = d.grid.size
    const path = (segments: Segment[]) => segments.map(({ a, b }) => `M${a.x} ${a.y}L${b.x} ${b.y}`).join(" ")
    const walls = path(resolveSightSegments({ ...g, doors: g.doors.map((o) => ({ ...o, locked: false, open: !o.secret })) }).filter(masonry(d)))
    const { plan } = d.current,
        solid = masonry(d)
    const doors = path(g.doors.filter((o) => !o.secret).map((o) => span(lines.get(o.wall)!, o)).filter((s) => !isFree(plan) || solid(s)))
    const free = isFree(plan) ? gapsOf(plan, d.settings.columns, d.settings.rows).map(({ a, b }) => ({ a: gridToWorld(d.grid, a), b: gridToWorld(d.grid, b) })).filter(solid) : []
    const gaps = path(free) + path(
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
    return { data, contrast, tiles: d.upload ? await detailTiles(bytes) : [] }
}
/** Quatro recortes sobrepostos no centro, para um mapa grande demais para um quadro só. Um único despacho. */
export async function detailTiles(bytes: Buffer): Promise<{ label: string; image: Buffer }[]> {
    const tiles: { label: string; image: Buffer }[] = [],
        { autoOrient: full } = await sharp(bytes).metadata()
    if (Math.max(full.width, full.height) <= 3072) return tiles
    const width = Math.ceil(full.width * 0.55),
        height = Math.ceil(full.height * 0.55)
    for (const top of [0, full.height - height])
        for (const left of [0, full.width - width]) {
            const image = await sharp(bytes)
                .autoOrient()
                .extract({ left, top, width, height })
                .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
                .jpeg({ quality: 90 })
                .toBuffer()
            const bounds = [left / full.width, top / full.height, (left + width) / full.width, (top + height) / full.height].map((x) => +(1000 * x).toFixed(3))
            tiles.push({
                label: `Detalhe [x1,y1,x2,y2]=[${bounds}]. Responda no sistema global da primeira imagem, sem repetir segmentos.`,
                image,
            })
        }
    return tiles
}
