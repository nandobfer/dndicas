import { PLAN_PARENTS, type PlanKind } from "./constants"
import { planRoutes, planTree, siblingSources, type PlanRoute, type PlanTree } from "./tree"
import type { PlanContent, PlanNode } from "./types"

/**
 * Posições do mapa (DND-126), calculadas e nunca gravadas: o mesmo plano dá sempre o mesmo desenho, em qualquer nível de zoom.
 * Os irmãos ocupam uma grade: colunas (ou linhas, dentro da sessão) pela ordem da história e rotas paralelas lado a lado.
 */

export interface PlanBox {
    /** Canto superior esquerdo, em coordenadas do mapa. */
    x: number
    y: number
    width: number
    height: number
}
export interface PlanArcBand extends PlanBox {
    id: string
    /** Trechos cheios da faixa: os capítulos com algo do arco, relativos ao início dela. */
    segments: { x: number; width: number }[]
    /** Itens que pertencem ao arco. */
    count: number
}
export interface PlanLine {
    id: string
    from: string
    to: string
    label: string
    /** `sequence`: ordem natural, sem caminho desenhado; `back`: volta a um ponto anterior. */
    kind: "path" | "choice" | "sequence"
    back: boolean
}
export interface PlanLayout {
    boxes: ReadonlyMap<string, PlanBox>
    arcs: readonly PlanArcBand[]
    lines: readonly PlanLine[]
    bounds: PlanBox
}

interface Flow {
    header: number
    pad: number
    gap: number
    lane: number
    min: { width: number; height: number }
    vertical: boolean
}
const FLOWS: Record<"root" | "chapter" | "session" | "scene", Flow> = {
    root: { header: 0, pad: 0, gap: 240, lane: 64, min: { width: 0, height: 0 }, vertical: false },
    chapter: { header: 144, pad: 32, gap: 88, lane: 40, min: { width: 640, height: 360 }, vertical: false },
    session: { header: 84, pad: 24, gap: 48, lane: 32, min: { width: 312, height: 220 }, vertical: true },
    scene: { header: 136, pad: 12, gap: 8, lane: 8, min: { width: 264, height: 136 }, vertical: true },
}
/** Altura do cabeçalho, onde ficam o título e o resumo do que há dentro. */
export const headerOf = (kind: PlanKind) => (kind === "event" || kind === "milestone" ? LEAVES[kind].height : FLOWS[kind].header)
const LEAVES = { event: { width: 240, height: 48 }, milestone: { width: 264, height: 112 } }
const ARC = { height: 160, gap: 24, offset: 72 }

const flowOf = (kind: PlanKind | null): Flow | null => (kind === null ? FLOWS.root : kind === "event" || kind === "milestone" ? null : FLOWS[kind])
/** Dentro da sessão e da cena a história desce; no resto, anda para a direita. */
export const isVertical = (kind: PlanKind | null) => flowOf(kind)?.vertical ?? false

type Size = Pick<PlanBox, "width" | "height">
interface Grid {
    size: Size
    /** Deslocamento de cada filho dentro do pai. */
    at: Map<string, { x: number; y: number }>
}

/** Grade dos irmãos: a coluna vem depois de todas as origens; a pista é a da primeira origem ou a próxima livre. */
function grid(siblings: readonly PlanNode[], sources: Map<string, string[]>, sizeOf: (id: string) => Size, flow: Flow): Grid {
    const cells = new Map<string, { rank: number; lane: number }>()
    const taken = new Set<string>()
    for (const { id } of siblings) {
        const from = (sources.get(id) ?? []).map((source) => cells.get(source)!)
        const rank = from.length ? Math.max(...from.map((cell) => cell.rank)) + 1 : 0
        let lane = from.length ? Math.min(...from.map((cell) => cell.lane)) : 0
        while (taken.has(`${rank}:${lane}`)) lane++
        taken.add(`${rank}:${lane}`)
        cells.set(id, { rank, lane })
    }
    const main = flow.vertical ? "height" : "width"
    const cross = flow.vertical ? "width" : "height"
    const extent = (axis: "rank" | "lane", side: "width" | "height") => {
        const list: number[] = []
        for (const { id } of siblings) {
            const index = cells.get(id)![axis]
            list[index] = Math.max(list[index] ?? 0, sizeOf(id)[side])
        }
        return Array.from(list, (value) => value ?? 0)
    }
    const starts = (sizes: number[], gap: number) => {
        let at = 0
        return sizes.map((size) => {
            const start = at
            at += size + gap
            return start
        })
    }
    const [ranks, lanes] = [extent("rank", main), extent("lane", cross)]
    const [rankAt, laneAt] = [starts(ranks, flow.gap), starts(lanes, flow.lane)]
    const total = (sizes: number[], gap: number) => sizes.reduce((sum, size) => sum + size, 0) + Math.max(0, sizes.length - 1) * gap
    const along = total(ranks, flow.gap)
    const across = total(lanes, flow.lane)
    const inner = flow.vertical ? { width: across, height: along } : { width: along, height: across }
    const filled = siblings.length > 0
    return {
        size: {
            width: Math.max(flow.min.width, inner.width + flow.pad * 2),
            height: Math.max(flow.min.height, flow.header + (filled ? inner.height + flow.pad : 0)),
        },
        at: new Map(
            siblings.map(({ id }) => {
                const { rank, lane } = cells.get(id)!
                const [x, y] = flow.vertical ? [laneAt[lane]!, rankAt[rank]!] : [rankAt[rank]!, laneAt[lane]!]
                return [id, { x: flow.pad + x, y: flow.header + y }]
            }),
        ),
    }
}

function lines(content: PlanContent, tree: PlanTree, routes: readonly PlanRoute[], sources: Map<string, string[]>): PlanLine[] {
    const nested = (a: string, b: string) => tree.ancestorsOf(b).some((node) => node.id === a)
    const drawn = routes.filter((route) => !nested(route.from, route.to) && !nested(route.to, route.from))
    // Uma rota que sai de dentro do irmão anterior já conta a ordem: não há linha natural por baixo dela.
    const covered = new Set(drawn.flatMap((route) => [route.from, ...tree.ancestorsOf(route.from).map((node) => node.id)].map((from) => `${from}>${route.to}`)))
    const natural = content.nodes.flatMap((node) =>
        // Os acontecimentos de uma cena são uma lista: a ordem deles se lê sem linhas.
        node.parentId && tree.byId.get(node.parentId)?.kind === "scene" ? [] : (sources.get(node.id) ?? []).filter((from) => !covered.has(`${from}>${node.id}`)).map((from): PlanLine => ({ id: `${from}>${node.id}`, from, to: node.id, label: "", kind: "sequence", back: false })),
    )
    return [...drawn.map((route): PlanLine => ({ id: route.id, from: route.from, to: route.to, label: route.label, kind: route.choice ? "choice" : "path", back: tree.positionOf(route.from) > tree.positionOf(route.to) })), ...natural]
}

/** Uma faixa por arco, acima dos capítulos que ele atravessa; faixas que não se cruzam dividem a mesma linha. */
function arcBands(content: PlanContent, tree: PlanTree, boxes: ReadonlyMap<string, PlanBox>): PlanArcBand[] {
    const rows: number[] = []
    const bands = content.arcs.flatMap((arc) => {
        const members = content.nodes.filter((node) => node.arcIds.includes(arc.id))
        const chapters = [...new Set(members.map((node) => tree.ancestorsOf(node.id).at(-1)?.id ?? node.id))].map((id) => boxes.get(id)!).sort((a, b) => a.x - b.x)
        if (!chapters.length) return []
        const x = chapters[0]!.x
        const end = Math.max(...chapters.map((box) => box.x + box.width))
        const segments: PlanArcBand["segments"] = []
        for (const box of chapters) {
            const last = segments.at(-1)
            // Capítulos paralelos ficam na mesma coluna: um trecho só.
            if (last && box.x - x <= last.x + last.width) last.width = Math.max(last.width, box.x + box.width - x - last.x)
            else segments.push({ x: box.x - x, width: box.width })
        }
        return [{ id: arc.id, x, end, segments, count: members.length }]
    })
    const placed = bands.map((band) => {
        let row = rows.findIndex((until) => until < band.x)
        if (row < 0) row = rows.length
        rows[row] = band.end
        return { band, row }
    })
    return placed.map(({ band: { id, x, end, segments, count }, row }) => ({ id, x, y: -ARC.offset - (rows.length - row) * (ARC.height + ARC.gap) + ARC.gap, width: end - x, height: ARC.height, segments, count }))
}

export function planLayout(content: PlanContent): PlanLayout {
    const tree = planTree(content)
    const routes = planRoutes(content)
    const sources = new Map<string, string[]>()
    const grids = new Map<string | null, Grid>()
    const sizes = new Map<string, Size>()
    const measure = (id: string | null, kind: PlanKind | null): Size => {
        const flow = flowOf(kind)
        if (!flow) return LEAVES[kind as keyof typeof LEAVES]
        const children = tree.childrenOf(id)
        for (const child of children) sizes.set(child.id, measure(child.id, child.kind))
        const from = siblingSources(children, routes, tree)
        for (const [child, list] of from) sources.set(child, list)
        const result = grid(children, from, (child) => sizes.get(child)!, flow)
        grids.set(id, result)
        return result.size
    }
    const size = measure(null, null)
    const boxes = new Map<string, PlanBox>()
    const settle = (id: string | null, x: number, y: number) => {
        for (const child of tree.childrenOf(id)) {
            const at = grids.get(id)!.at.get(child.id)!
            boxes.set(child.id, { x: x + at.x, y: y + at.y, ...sizes.get(child.id)! })
            settle(child.id, x + at.x, y + at.y)
        }
    }
    settle(null, 0, 0)
    const arcs = arcBands(content, tree, boxes)
    const top = Math.min(0, ...arcs.map((band) => band.y))
    return { boxes, arcs, lines: lines(content, tree, routes, sources), bounds: { x: 0, y: top, width: size.width, height: size.height - top } }
}

export interface PlanDrop {
    parentId: string | null
    index: number
}

const contains = (box: PlanBox, x: number, y: number) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height

/** Onde o item solto naquele ponto entra: o lugar mais interno que aceita o tipo e a posição entre os irmãos. Nulo se ali não cabe. */
export function planDrop(content: PlanContent, layout: PlanLayout, id: string, point: { x: number; y: number }): PlanDrop | null {
    const tree = planTree(content)
    const node = tree.byId.get(id)
    if (!node) return null
    const own = new Set(tree.subtreeOf(id).map((item) => item.id))
    const accepts = (kind: PlanKind | null) => PLAN_PARENTS[node.kind].includes(kind)
    const under = tree.sequence.filter((other) => !own.has(other.id) && accepts(other.kind) && contains(layout.boxes.get(other.id)!, point.x, point.y))
    // Na sequência, quem está dentro vem depois de quem o contém.
    const parent = under.at(-1) ?? null
    if (!parent && !accepts(null)) return null
    const vertical = isVertical(parent?.kind ?? null)
    const siblings = tree.childrenOf(parent?.id ?? null).filter((sibling) => sibling.id !== id)
    let index = 0
    siblings.forEach((sibling, i) => {
        const box = layout.boxes.get(sibling.id)!
        const before = vertical ? box.y + box.height / 2 < point.y : box.x + box.width / 2 < point.x
        if (before) index = i + 1
    })
    return { parentId: parent?.id ?? null, index }
}

const MARK = 6
/** O traço que mostra onde o item solto vai entrar. */
export function dropMark(content: PlanContent, layout: PlanLayout, id: string, { parentId, index }: PlanDrop): PlanBox | null {
    const tree = planTree(content)
    const parent = parentId ? tree.byId.get(parentId) : null
    const flow = flowOf(parent?.kind ?? null)
    if (!flow) return null
    const siblings = tree.childrenOf(parentId).filter((sibling) => sibling.id !== id)
    const [next, last] = [siblings[index], siblings.at(-1)]
    const holder = parentId ? layout.boxes.get(parentId)! : layout.bounds
    if (!next && !last) return flow.vertical ? { x: holder.x + flow.pad, y: holder.y + flow.header, width: holder.width - flow.pad * 2, height: MARK } : { x: holder.x + flow.pad, y: holder.y + flow.header, width: MARK, height: Math.max(MARK, holder.height - flow.header - flow.pad) }
    const box = layout.boxes.get((next ?? last)!.id)!
    const half = flow.gap / 2
    if (flow.vertical) return { x: box.x, y: (next ? box.y - half : box.y + box.height + half) - MARK / 2, width: box.width, height: MARK }
    return { x: (next ? box.x - half : box.x + box.width + half) - MARK / 2, y: box.y, width: MARK, height: box.height }
}
