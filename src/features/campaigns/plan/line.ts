import type { PlanLine } from "./layout"
import { branchesTo, entryOf, isLeftOut, planRoutes, planTree, siblingFlow, type PlanRoute, type PlanTree, type SiblingFlow } from "./tree"
import type { PlanContent, PlanNode } from "./types"

/**
 * O plano como um traçado da esquerda para a direita (DND-149). As posições são calculadas uma vez, em casas, e nunca gravadas: o
 * zoom só muda quantos pixels tem uma casa. A altura é contada em faixas. Módulo puro.
 */

export interface LinePoint {
    id: string
    /** Casa, sempre inteira: as curvas passam entre elas. */
    x: number
    lane: number
    /** 0 no nível das sessões, 1 dentro delas, 2 dentro das cenas. */
    rank: number
    prev: readonly string[]
    next: readonly string[]
}
export interface LineLink extends PlanLine {
    /** De onde a rota sai e aonde chega no plano: `from` e `to` são os pontos por onde ela passa na linha. */
    source: string
    target: string
    /** Faixa em que ela corre entre as duas curvas. */
    lane: number
    /** Casas que a curva da saída e a da chegada ocupam. */
    leave: number
    arrive: number
}
/** Bifurcação que cabe num ponto só quando fica estreita demais: tudo entre a saída e o reencontro, ou o fim das rotas. */
export interface LineFork {
    from: string
    to: string | null
    inside: readonly string[]
    routes: number
    /** Última casa ocupada. */
    end: number
}
export interface LineChapter {
    id: string
    start: number
    end: number
    top: number
    bottom: number
    /** Linha do título: capítulos paralelos não dividem a mesma. */
    row: number
}
export interface CampaignLine {
    /** Na ordem da história, que é também a do traçado. */
    points: ReadonlyMap<string, LinePoint>
    links: readonly LineLink[]
    forks: readonly LineFork[]
    chapters: readonly LineChapter[]
    /** O ponto que representa cada item: o próprio ou, num capítulo, o primeiro dele. */
    pointOf: (id: string) => string | null
    width: number
    lanes: number
    rows: number
}

const GAPS = [6, 2, 1]
const CHAPTER_GAP = 2
const FORK_GAP = 2
/** Uma curva não passa disto: o resto da rota corre reto, em paralelo às outras. */
const CURVE = 4

type Draft = Omit<LineLink, "lane" | "leave" | "arrive">

/** As ligações entre os pontos. O que está dentro de uma sessão vem depois dela, na mesma linha. */
function linksOf(content: PlanContent, tree: PlanTree) {
    const flows = new Map<string | null, SiblingFlow>()
    const routes = planRoutes(content)
    const flowOf = (id: string | null) => {
        if (!flows.has(id)) flows.set(id, siblingFlow(tree.childrenOf(id), routes, tree))
        return flows.get(id)!
    }
    const exits = new Map<string, string[]>()
    const exitsOf = (id: string): string[] => {
        if (!exits.has(id)) exits.set(id, tree.childrenOf(id).length ? flowOf(id).open.flatMap(exitsOf) : [id])
        return exits.get(id)!
    }
    const nested = (a: string, b: string) => tree.ancestorsOf(b).some((node) => node.id === a)
    const drawn = routes.filter((route) => !nested(route.from, route.to) && !nested(route.to, route.from))
    const isBack = (route: PlanRoute) => tree.positionOf(route.from) > tree.positionOf(route.to)

    const links = new Map<string, Draft>()
    const prev = new Map<string, string[]>()
    const leaving = new Set<string>()
    const link = (from: string, to: string, rest: Pick<Draft, "label" | "kind" | "source" | "target">) => {
        const key = `${from}>${to}`
        const known = links.get(key)
        if (known && (known.label || !rest.label)) return
        if (!known) prev.set(to, [...(prev.get(to) ?? []), from])
        leaving.add(from)
        links.set(key, { id: key, from, to, back: false, ...rest })
    }
    const into = (id: string) => entryOf(tree.byId.get(id)!, tree)
    const ahead = drawn.filter((route) => !isBack(route))
    for (const route of ahead) for (const from of exitsOf(route.from)) link(from, into(route.to), { label: route.label, kind: route.choice ? "choice" : "path", source: route.from, target: route.to })

    const byHand = new Set(links.keys())
    /** Do mesmo ponto saem, desenhadas, a rota que passa por `from` e a que chega em `to`: são alternativas, e uma não segue a outra. */
    const rivals = (from: string, to: string) => [...branchesTo(from, (id) => prev.get(id) ?? [])].some(([fork, exits]) => byHand.has(`${fork}>${to}`) && [...exits].some((exit) => byHand.has(`${fork}>${exit}`)))
    const inside = (id: string, holder: string) => id === holder || nested(holder, id)
    /** Saídas de um capítulo que abre outros por rotas desenhadas: as que não têm rota esperam o próximo capítulo sem rota. */
    let waiting: string[] = []
    for (const node of tree.sequence) {
        const natural = { label: "", kind: "sequence" as const, target: node.id }
        const parent = node.parentId ? tree.byId.get(node.parentId)! : null
        if (parent && parent.kind !== "chapter" && tree.childrenOf(parent.id)[0] === node) link(parent.id, node.id, { ...natural, source: parent.id })
        const to = into(node.id)
        const joined = [...(prev.get(to) ?? [])]
        const { sources } = flowOf(node.parentId)
        if (!parent) {
            waiting = waiting.filter((from) => !leaving.has(from) && !isLeftOut(from, joined, (id) => prev.get(id) ?? []))
            if (!joined.length) for (const from of waiting) link(from, to, { ...natural, source: from })
        }
        for (const source of sources.get(node.id) ?? []) {
            if (ahead.some((route) => route.to === node.id && inside(route.from, source))) continue
            if (to !== node.id && ahead.some((route) => route.to === to && inside(route.from, source)) && [...sources.values()].filter((list) => list.includes(source)).length > 1) {
                waiting.push(...exitsOf(source))
                continue
            }
            for (const from of exitsOf(source)) {
                if (isLeftOut(from, joined, (id) => prev.get(id) ?? [])) continue
                if (!parent && rivals(from, to)) {
                    waiting.push(from)
                    continue
                }
                link(from, to, { ...natural, source: tree.byId.get(source)!.kind === "chapter" ? from : source })
            }
        }
    }
    const back = drawn.filter(isBack).map((route): Draft => ({ id: route.id, from: exitsOf(route.from).at(-1)!, to: into(route.to), source: route.from, target: route.to, label: route.label, kind: route.choice ? "choice" : "path", back: true }))
    return { links: [...links.values()], back: back.filter((item) => item.from !== item.to), open: new Set([...flowOf(null).open.flatMap(exitsOf), ...waiting.filter((id) => !leaving.has(id))]) }
}

interface Block {
    lanes: Map<string, number>
    /** Faixa própria das rotas que pulam pontos. */
    own: Map<string, number>
    top: number
    bottom: number
}
interface Graph {
    order: ReadonlyMap<string, number>
    x: ReadonlyMap<string, number>
    prev: ReadonlyMap<string, readonly string[]>
    next: ReadonlyMap<string, readonly string[]>
}
const NONE: readonly string[] = []
const EMPTY_BLOCK = (): Block => ({ lanes: new Map(), own: new Map(), top: 0, bottom: 0 })

/** Junta os itens que se ligam entre si dentro do trecho. */
function componentsOf(ids: readonly string[], { next }: Pick<Graph, "next">): string[][] {
    const inside = new Set(ids)
    const root = new Map(ids.map((id) => [id, id]))
    const find = (id: string): string => {
        let at = id
        while (root.get(at) !== at) at = root.get(at)!
        root.set(id, at)
        return at
    }
    for (const id of ids) for (const to of next.get(id) ?? NONE) if (inside.has(to)) root.set(find(to), find(id))
    const groups = new Map<string, string[]>()
    for (const id of ids) groups.set(find(id), [...(groups.get(find(id)) ?? []), id])
    return [...groups.values()]
}

/** Rotas que se cruzam sem um ponto comum: cada uma segue na sua faixa enquanto pode e pula para a livre mais próxima. */
function untangle(ids: readonly string[], { x, prev }: Graph): Block {
    const inside = new Set(ids)
    const taken: { lane: number; from: number; to: number }[] = []
    const free = (lane: number, from: number, to: number) => !taken.some((item) => item.lane === lane && item.from < to && item.to > from)
    const lanes = new Map<string, number>()
    for (const id of ids) {
        const before = (prev.get(id) ?? NONE).find((item) => inside.has(item))
        const at = x.get(id)!
        const from = before ? x.get(before)! + 0.25 : at - 0.5
        const start = before ? lanes.get(before)! : 0
        let lane = start
        for (let step = 1; !free(lane, from, at + 0.25); step++) lane = start + (step % 2 ? (step + 1) / 2 : -step / 2)
        taken.push({ lane, from, to: at + 0.25 })
        lanes.set(id, lane)
    }
    const list = [...lanes.values()]
    const middle = (Math.min(...list) + Math.max(...list)) / 2
    for (const [id, lane] of lanes) lanes.set(id, lane - middle)
    return { lanes, own: new Map(), top: Math.min(...list) - middle, bottom: Math.max(...list) - middle }
}

/**
 * Faixas de um trecho entre dois pontos. Quem está em todas as rotas dele fica no eixo; entre dois desses, as rotas se afastam em
 * torno do eixo e o reencontro volta a ele.
 */
function spread(ids: readonly string[], graph: Graph, ends: { from: string | null; to: string | null }, forks: LineFork[]): Block {
    const inside = new Set(ids)
    const { order, prev, next, x } = graph
    const at = (id: string) => order.get(id)!
    const outer = (list: readonly string[] | undefined) => !list?.length || list.some((id) => !inside.has(id))
    const block = EMPTY_BLOCK()
    // Ninguém pula um ponto do eixo: nenhuma ligação começa antes dele e termina depois.
    let reach = Math.max(...ids.filter((id) => outer(prev.get(id))).map(at))
    const axis: string[] = []
    for (const id of ids) {
        if (reach <= at(id)) axis.push(id)
        reach = Math.max(reach, outer(next.get(id)) ? Infinity : 0, ...(next.get(id) ?? NONE).filter((to) => inside.has(to)).map(at))
    }
    for (const id of axis) block.lanes.set(id, 0)

    const stops = [null, ...axis, null]
    for (let i = 0; i < stops.length - 1; i++) {
        const [a, b] = [stops[i]!, stops[i + 1]!]
        const between = ids.filter((id) => (!a || at(id) > at(a)) && (!b || at(id) < at(b)))
        if (!between.length) continue
        // A ligação direta entre as pontas pula o que está no meio: ela precisa de uma faixa só dela.
        const direct = b ? (prev.get(b) ?? NONE).filter((id) => id === a || (!a && !inside.has(id))).map((id) => `${id}>${b}`) : a ? (next.get(a) ?? NONE).filter((id) => !inside.has(id)).map((id) => `${a}>${id}`) : []
        const parts = componentsOf(between, graph)
        const from = a ?? ends.from
        const to = b ?? ends.to
        const blocks = parts.map((part) => (part.length === ids.length ? untangle(part, graph) : spread(part, graph, { from, to }, forks)))
        const routes = blocks.length + (direct.length ? 1 : 0)
        if (from && routes > 1) forks.push({ from, to, inside: between, routes, end: to ? x.get(to)! : Math.max(...between.map((id) => x.get(id)!)) })
        if (direct.length) blocks.push({ ...EMPTY_BLOCK(), own: new Map(direct.map((key) => [key, 0])) })
        const axes: number[] = []
        blocks.forEach((item, index) => axes.push(index ? axes[index - 1]! + blocks[index - 1]!.bottom + 1 - item.top : 0))
        const middle = (axes[0]! + axes.at(-1)!) / 2
        blocks.forEach((item, index) => {
            const shift = axes[index]! - middle
            for (const [id, lane] of item.lanes) block.lanes.set(id, lane + shift)
            for (const [key, lane] of item.own) block.own.set(key, lane + shift)
            block.top = Math.min(block.top, item.top + shift)
            block.bottom = Math.max(block.bottom, item.bottom + shift)
        })
    }
    return block
}

interface Taken {
    lane: number
    from: number
    to: number
    link?: Draft
}

export function campaignLine(content: PlanContent): CampaignLine {
    const tree = planTree(content)
    const rankOf = (node: PlanNode): number => {
        const parent = node.parentId ? tree.byId.get(node.parentId)! : null
        return !parent || parent.kind === "chapter" ? 0 : rankOf(parent) + 1
    }
    const nodes = tree.sequence.filter((node) => node.kind !== "chapter" || !tree.childrenOf(node.id).length)
    const order = new Map(nodes.map((node, index) => [node.id, index]))
    const { links, back, open } = linksOf(content, tree)
    links.sort((a, b) => order.get(a.from)! - order.get(b.from)! || order.get(a.to)! - order.get(b.to)!)
    const prev = new Map<string, string[]>(nodes.map((node) => [node.id, []]))
    const next = new Map<string, string[]>(nodes.map((node) => [node.id, []]))
    for (const { from, to } of links) {
        next.get(from)!.push(to)
        prev.get(to)!.push(from)
    }
    const chapterOf = (node: PlanNode) => tree.ancestorsOf(node.id).at(-1)?.id ?? node.id
    const x = new Map<string, number>()
    for (const node of nodes) {
        const before = prev.get(node.id)!
        const gap = GAPS[rankOf(node)]! + (before.length > 1 ? FORK_GAP : 0)
        const starts = before.map((id) => x.get(id)! + gap + (next.get(id)!.length > 1 ? FORK_GAP : 0) + (chapterOf(tree.byId.get(id)!) !== chapterOf(node) ? CHAPTER_GAP : 0))
        x.set(node.id, Math.max(0, ...starts))
    }

    // O que leva até onde a história está em aberto fica perto do eixo; a rota que termina antes vai para fora.
    const alive = new Set<string>()
    for (const { id } of [...nodes].reverse()) if (open.has(id) || next.get(id)!.some((to) => alive.has(to))) alive.add(id)
    const lanes = new Map<string, number>()
    const own = new Map<string, number>()
    const forks: LineFork[] = []
    const taken: Taken[] = []
    const via = new Map<string, number>()
    const isFree = (from: number, to: number, lane: number, room: number, link?: Draft) => !taken.some((item) => Math.abs(item.lane - lane) < room && item.from < to && item.to > from && !(link && item.link && (item.link.from === link.from || item.link.to === link.to)))
    const nearest = (start: number, fits: (lane: number) => boolean) => {
        for (let step = 0; ; step++) for (const lane of [start + step / 2, start - step / 2]) if (fits(lane)) return lane
    }
    const settle = (block: Block, shift: number) => {
        for (const [id, lane] of block.lanes) {
            lanes.set(id, lane + shift)
            taken.push({ lane: lane + shift, from: x.get(id)! - 0.25, to: x.get(id)! + 0.25 })
        }
        for (const [key, lane] of block.own) own.set(key, lane + shift)
    }
    const draw = (link: Draft, lane: number) => {
        via.set(link.id, lane)
        taken.push({ lane, from: x.get(link.from)! + 0.25, to: x.get(link.to)! - 0.25, link })
    }
    const runs = (link: Draft): [number, number] => [x.get(link.from)! + 0.25, x.get(link.to)! - 0.25]
    const connect = (list: readonly Draft[]) => {
        const rest: Draft[] = []
        for (const link of list) {
            const [a, b] = [lanes.get(link.from)!, lanes.get(link.to)!]
            const known = own.get(link.id)
            const wanted = known !== undefined ? [known] : next.get(link.from)!.length > 1 ? [b, a] : [a, b]
            const lane = wanted.find((item) => isFree(...runs(link), item, 0.5, link))
            if (lane === undefined) rest.push(link)
            else draw(link, lane)
        }
        for (const link of rest) draw(link, nearest((lanes.get(link.from)! + lanes.get(link.to)!) / 2, (lane) => isFree(...runs(link), lane, 1, link)))
    }
    const graph = (ids: ReadonlySet<string>): Graph => ({ order, x, prev, next: new Map([...ids].map((id) => [id, next.get(id)!.filter((to) => ids.has(to))])) })
    if (alive.size) settle(spread(nodes.filter(({ id }) => alive.has(id)).map(({ id }) => id), graph(alive), { from: null, to: null }, forks), 0)
    connect(links.filter((link) => alive.has(link.from) && alive.has(link.to)))
    const ending = nodes.filter(({ id }) => !alive.has(id)).map(({ id }) => id)
    for (const part of componentsOf(ending, { next })) {
        const inside = new Set(part)
        const doors = [...new Set(part.flatMap((id) => prev.get(id)!.filter((from) => !inside.has(from))))]
        const from = doors[0] ?? null
        const block = spread(part, graph(inside), { from: doors.length === 1 ? from : null, to: null }, forks)
        const end = Math.max(...part.map((id) => x.get(id)!))
        const start = Math.min(...(doors.length ? doors : part).map((id) => x.get(id)!))
        const near = from ? lanes.get(from)! : 0
        const rows = Array.from({ length: Math.ceil((block.bottom - block.top) * 2) + 1 }, (_, i) => Math.min(block.bottom, block.top + i / 2))
        settle(block, nearest(near, (shift) => rows.every((row) => isFree(start + 0.25, end + 1, row + shift, 1))))
        if (from && doors.length === 1) forks.push({ from, to: null, inside: part, routes: 1, end })
        connect(links.filter((link) => inside.has(link.to)))
    }

    const all = [...lanes.values(), ...via.values()]
    const top = all.length ? Math.min(...all) : 0
    const points = new Map(nodes.map((node): [string, LinePoint] => [node.id, { id: node.id, x: x.get(node.id)!, lane: lanes.get(node.id)! - top, rank: rankOf(node), prev: prev.get(node.id)!, next: next.get(node.id)! }]))
    const list = [...points.values()]
    /** Até onde a curva pode ir sem alcançar um ponto das faixas que ela cruza. */
    const roomFor = (from: LinePoint, to: LinePoint, lane: number, out: boolean) => {
        const at = out ? from : to
        if (at.lane === lane) return 0
        const [low, high] = [Math.min(at.lane, lane), Math.max(at.lane, lane)]
        const near = list.filter((point) => point !== at && point.x > from.x && point.x < to.x && point.lane >= low && point.lane <= high).map((point) => Math.abs(point.x - at.x))
        const both = from.lane !== lane && to.lane !== lane
        return Math.min(CURVE, (to.x - from.x) / (both ? 2 : 1), ...near)
    }
    const drawn = links.map((link): LineLink => {
        const [from, to, lane] = [points.get(link.from)!, points.get(link.to)!, via.get(link.id)! - top]
        return { ...link, lane, leave: roomFor(from, to, lane, true), arrive: roomFor(from, to, lane, false) }
    })
    const width = Math.max(0, ...list.map((point) => point.x))
    const chapters = tree.childrenOf(null).map((chapter): LineChapter => {
        const items = tree.subtreeOf(chapter.id).flatMap((node) => points.get(node.id) ?? [])
        const [columns, levels] = [items.map((point) => point.x), items.map((point) => point.lane)]
        return { id: chapter.id, start: Math.min(...columns), end: Math.max(...columns), top: Math.min(...levels), bottom: Math.max(...levels), row: 0 }
    })
    const rows: number[] = []
    for (const chapter of [...chapters].sort((a, b) => a.start - b.start)) {
        const row = rows.findIndex((end) => end < chapter.start)
        chapter.row = row < 0 ? rows.length : row
        rows[chapter.row] = chapter.end
    }
    return {
        points,
        links: [...drawn, ...back.map((link): LineLink => ({ ...link, lane: 0, leave: 0, arrive: 0 }))],
        forks,
        chapters,
        pointOf: (id) => {
            const node = tree.byId.get(id)
            return node ? entryOf(node, tree) : null
        },
        width,
        lanes: all.length ? Math.max(...all) - top : 0,
        rows: rows.length,
    }
}
