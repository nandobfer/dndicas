import type { CampaignLine, LineLink, LinePoint } from "./line"
import type { PlanTree } from "./tree"
import type { PlanContent } from "./types"
import { describeItem, lineStage, type PlanDirection, type PlanStage } from "./view"

/** O que a Linha mostra em cada zoom (DND-149): pontos, grupos, rótulos, traço vivido e o conteúdo da prévia. Módulo puro. */

/** Distância entre faixas, em pixels, quando há altura: meia faixa ainda cabe um toque. Ao enquadrar um plano mais alto que a tela, ela encolhe. */
export const LANE = 88
/** Espaço mínimo entre dois pontos. */
export const LINE_GAP = { fine: 28, coarse: 44 } as const
const MARGIN = 0.08

/** Até que profundidade os pontos aparecem: 0 sessões, 1 cenas, 2 acontecimentos. Com margem, para não piscar no limite. */
export function lineDetail(scale: number, gap: number, previous?: number): number {
    const at = (value: number) => (value >= gap ? 2 : value * 2 >= gap ? 1 : 0)
    if (previous === undefined) return at(scale)
    return Math.max(at(scale / (1 + MARGIN)), Math.min(previous, at(scale * (1 + MARGIN))))
}

export interface LineMark {
    /** O item mais importante dali: é onde o ponto fica. */
    id: string
    x: number
    lane: number
    /** Todos os que ele representa, na ordem da história. */
    items: readonly string[]
    /** Rotas recolhidas num ponto só; nulo se a bifurcação está aberta ou se há mais que ela aqui. */
    routes: number | null
}

export interface LineFocus {
    current: string | null
    selected: string | null
}

const isDecision = (point: LinePoint, content: ReadonlyMap<string, number>) => point.next.length > 1 || (content.get(point.id) ?? 0) > 1

/**
 * Os pontos deste zoom. Quem fica a menos de `gap` pixels de um mais importante entra no grupo dele, então dois pontos nunca se
 * encostam. Se nem as faixas vizinhas cabem lado a lado, as rotas se recolhem no ponto de onde saem. Agora, item aberto, decisões, reencontros e fins de rota mandam no grupo e nunca somem num comum.
 */
export function lineMarks(line: CampaignLine, content: Pick<PlanContent, "nodes">, { scale, gap, detail, lane = LANE, current, selected }: { scale: number; gap: number; detail: number; lane?: number } & LineFocus): LineMark[] {
    const choices = new Map(content.nodes.map((node) => [node.id, node.milestone?.choices.length ?? 0]))
    const order = new Map([...line.points.keys()].map((id, index) => [id, index]))
    const weight = (point: LinePoint) => (point.id === current ? 5 : point.id === selected ? 4 : isDecision(point, choices) ? 3 : point.prev.length > 1 ? 2 : !point.next.length ? 1 : 0)
    const folded = new Map<string, string>()
    // A saída de uma bifurcação pode estar dentro de outra, também recolhida.
    const outer = (id: string): string => (folded.has(id) ? outer(folded.get(id)!) : id)
    // As rotas de uma mesma escolha se recolhem juntas ou não se recolhem: o ponto diz quantas são.
    const span = new Map<string, number>()
    for (const { from, end } of line.forks) span.set(from, Math.max(span.get(from) ?? 0, end - line.points.get(from)!.x))
    // Da mais larga à mais estreita: a de dentro some junto com a de fora.
    for (const fork of [...line.forks].sort((a, b) => span.get(b.from)! - span.get(a.from)!)) {
        const from = line.points.get(fork.from)!
        if (folded.has(from.id) || (lane >= gap && span.get(from.id)! * scale >= gap * 2)) continue
        for (const id of fork.inside) if (!folded.has(id) && id !== current && id !== selected) folded.set(id, from.id)
    }
    const shown = [...line.points.values()]
        .filter((point) => !folded.has(point.id) && (point.rank <= detail || weight(point) > 0))
        .map((point) => ({ point, weight: weight(point) }))
        .sort((a, b) => b.weight - a.weight || a.point.rank - b.point.rank || order.get(a.point.id)! - order.get(b.point.id)!)
    const marks: { point: LinePoint; items: string[] }[] = []
    const holder = new Map<string, string[]>()
    for (const { point } of shown) {
        const near = marks.reduce<(typeof marks)[number] | null>((best, mark) => {
            const distance = Math.abs(mark.point.x - point.x)
            return distance * scale < gap && Math.abs(mark.point.lane - point.lane) * lane < gap && (!best || distance < Math.abs(best.point.x - point.x)) ? mark : best
        }, null)
        const mark = near ?? { point, items: [] }
        mark.items.push(point.id)
        holder.set(point.id, mark.items)
        if (!near) marks.push(mark)
    }
    for (const id of folded.keys()) if (line.points.get(id)!.rank <= detail || weight(line.points.get(id)!) > 0) holder.get(outer(id))!.push(id)
    return marks
        .map(({ point, items }): LineMark => ({ id: point.id, x: point.x, lane: point.lane, items: items.sort((a, b) => order.get(a)! - order.get(b)!), routes: items.length > 1 && items.every((id) => id === point.id || (folded.has(id) && outer(id) === point.id)) ? point.next.length : null }))
        .sort((a, b) => a.x - b.x || a.lane - b.lane)
}

/** Que ponto da tela representa cada item: o próprio, o grupo dele ou a sessão que o contém. */
export function markOf(marks: readonly LineMark[], line: CampaignLine, tree: PlanTree): (id: string) => string | null {
    const known = new Map(marks.flatMap((mark) => mark.items.map((id) => [id, mark.id] as const)))
    return (id) => {
        for (let at: string | null | undefined = line.pointOf(id); at; at = tree.byId.get(at)?.parentId) if (known.has(at)) return known.get(at)!
        return null
    }
}

export interface LineLabel {
    /** O ponto ou, no nome de uma opção, a ligação. */
    id: string
    text: string
    option: boolean
    /** Canto superior esquerdo, em pixels a partir do começo do desenho neste zoom. */
    x: number
    y: number
    width: number
}
export const LABEL_HEIGHT = 20
const LABEL = { char: 7.2, pad: 16, min: 40, max: 168, offset: 15, air: 6 }
const DOT = 14
const NOW_BADGE = 58
/** Com menos que isto, um nome cortado já não diz nada. */
const READABLE = 64

/** Rótulos em ordem de importância; só entra o que não encosta em outro rótulo nem num ponto. */
export function lineLabels(marks: readonly LineMark[], line: CampaignLine, tree: PlanTree, { scale, lane = LANE, current, selected }: { scale: number; lane?: number } & LineFocus): LineLabel[] {
    interface Box { x: number; y: number; width: number; height: number }
    const taken: Box[] = marks.map((mark) => ({ x: mark.x * scale - DOT, y: mark.lane * lane - DOT, width: DOT * 2, height: DOT * 2 }))
    const clear = (box: Box) => !taken.some((other) => box.x < other.x + other.width + LABEL.air && other.x < box.x + box.width + LABEL.air && box.y < other.y + other.height && other.y < box.y + box.height)
    const labels: LineLabel[] = []
    const widthOf = (text: string) => Math.min(LABEL.max, Math.max(LABEL.min, Math.ceil(text.length * LABEL.char + LABEL.pad)))
    const end = line.width * scale
    const place = (id: string, text: string, option: boolean, center: number, tops: readonly number[], width: number) => {
        // Nas pontas o rótulo se encosta na margem em vez de sair da tela.
        const x = Math.min(Math.max(center - width / 2, -44), Math.max(-44, end + 44 - width))
        const y = tops.find((top) => clear({ x, y: top, width, height: LABEL_HEIGHT }))
        if (y === undefined) return false
        taken.push({ x, y, width, height: LABEL_HEIGHT })
        labels.push({ id, text, option, x, y, width })
        return true
    }
    const first = (mark: LineMark) => mark.id === current || mark.id === selected
    const named = (mark: LineMark) => {
        const text = mark.routes ? `${mark.routes} rotas` : mark.items.length > 1 && mark.id !== current && mark.id !== selected ? null : tree.byId.get(mark.id)!.title
        if (!text) return
        const [badge, full] = [mark.id === current ? NOW_BADGE : 0, widthOf(text)]
        const at = (label: string, width: number) => place(mark.id, label, false, mark.x * scale, [mark.lane * lane + LABEL.offset, mark.lane * lane - LABEL.offset - LABEL_HEIGHT], width + badge)
        if (at(text, full) || !first(mark)) return
        // Agora e o item aberto se encolhem em vez de sumir; do primeiro sobra ao menos o selo.
        if (!(full > READABLE && at(text, READABLE)) && badge) at("", 0)
    }
    const points = (mark: LineMark) => line.points.get(mark.id)!
    for (const mark of marks) if (mark.id === current) named(mark)
    for (const mark of marks) if (mark.id === selected && mark.id !== current) named(mark)
    for (const mark of marks) if (!first(mark) && (mark.routes || points(mark).next.length > 1)) named(mark)
    for (const link of line.links) {
        if (!link.label) continue
        const [from, to] = [line.points.get(link.from)!, line.points.get(link.to)!]
        if (link.back) {
            const [full, room] = [widthOf(link.label), (from.x - to.x) * scale]
            const width = Math.min(full, room)
            if (width >= Math.min(full, READABLE)) place(link.id, link.label, true, ((from.x + to.x) / 2) * scale, [backLane(line, lane) - LABEL_HEIGHT / 2], width)
            continue
        }
        // Só no trecho reto: fora dele o nome cairia sobre a curva, sobre a rota vizinha ou sobre um ponto.
        const dot = DOT + LABEL.air + 1
        const [start, stop] = [(from.x + link.leave) * scale + (link.leave ? 0 : dot), (to.x - link.arrive) * scale - (link.arrive ? 0 : dot)]
        const full = widthOf(link.label)
        const width = Math.min(full, stop - start)
        if (width >= Math.min(full, READABLE)) place(link.id, link.label, true, (start + stop) / 2, [link.lane * lane - LABEL_HEIGHT / 2], width)
    }
    for (const rank of [0, 1, 2]) for (const mark of marks) if (!first(mark) && !mark.routes && points(mark).next.length < 2 && points(mark).rank === rank) named(mark)
    return labels
}

/** Pontos por onde a história já passou, e onde ela está. Numa bifurcação, só o que tem fato publicado conta. */
export function walkedPoints(line: CampaignLine, tree: PlanTree, stages: ReadonlyMap<string, PlanStage>, current: string | null): Set<string> {
    /** Está numa rota de uma escolha feita dentro do item: o item ter acontecido não diz que se passou por ela. */
    const optional = (id: string, item: string) => line.forks.some((fork) => fork.inside.includes(id) && (fork.from === item || tree.ancestorsOf(fork.from).some((node) => node.id === item)))
    const now = current && line.pointOf(current)
    const own = (id: string) => stages.get(id) === "lived" || id === now
    return new Set([...line.points.keys()].filter((id) => tree.subtreeOf(id).some((node) => own(node.id)) || tree.ancestorsOf(id).some((node) => stages.get(node.id) === "lived" && !optional(id, node.id))))
}

/** Altura por onde passam as voltas: abaixo de todas as faixas e dos rótulos delas. */
const backLane = (line: Pick<CampaignLine, "lanes">, lane: number) => line.lanes * lane + 46

/** O traçado de uma ligação neste zoom: curva até a faixa dela, reta e curva até o destino. A volta passa por baixo de tudo. */
export function trackPath(link: LineLink, line: CampaignLine, scale: number, lane = LANE): string {
    const [from, to] = [line.points.get(link.from)!, line.points.get(link.to)!]
    const [x1, y1, x2, y2] = [from.x * scale, from.lane * lane, to.x * scale, to.lane * lane]
    if (link.back) {
        const low = backLane(line, lane)
        return `M${x1} ${y1}C${x1 + 34} ${y1} ${x1 + 34} ${low} ${x1} ${low}L${x2} ${low}C${x2 - 36} ${low} ${x2 - 36} ${y2 + 26} ${x2 - 11} ${y2 + 11}`
    }
    const curve = (a: number, ya: number, b: number, yb: number) => (a === b ? "" : `C${(a + b) / 2} ${ya} ${(a + b) / 2} ${yb} ${b} ${yb}`)
    const [out, back, y] = [(from.x + link.leave) * scale, (to.x - link.arrive) * scale, link.lane * lane]
    return `M${x1} ${y1}${curve(x1, y1, out, y)}L${back} ${y}${curve(back, y, x2, y2)}`
}

/** O traço de cada ligação: contínuo só no caminho que se sabe percorrido. */
export function linkStages(line: CampaignLine, tree: PlanTree, stages: ReadonlyMap<string, PlanStage>, current: string | null): Map<string, PlanStage> {
    const walked = walkedPoints(line, tree, stages, current)
    const direct = new Set(line.forks.map((fork) => `${fork.from}>${fork.to}`))
    const lived = ({ from, to }: LineLink) => {
        if (!walked.has(from) || !walked.has(to)) return false
        const [exits, entries] = [line.points.get(from)!.next, line.points.get(to)!.prev]
        if (exits.length === 1 && entries.length === 1) return true
        return !direct.has(`${from}>${to}`) && exits.filter((id) => walked.has(id)).length === 1 && entries.filter((id) => walked.has(id)).length === 1
    }
    const stageOf = (id: string) => (walked.has(id) ? "lived" : stages.get(id)!)
    return new Map(
        line.links.map((link) => {
            const planned = lineStage(stageOf(link.from), stageOf(link.to))
            return [link.id, lived(link) ? "lived" : planned === "lived" ? "prepared" : planned]
        }),
    )
}

export interface PreviewOption {
    id: string
    label: string
    /** Nulo: a alternativa ainda não tem destino. */
    target: string | null
    /** O passo seguinte ao destino, quando é um só. */
    then: string | null
    back: boolean
    /** Ligações que ela percorre, para realçar. */
    links: readonly string[]
}
export interface LinePreviewContent {
    kind: "group" | "item"
    /** Os nós de dentro ou, num grupo, os que ele reúne. */
    sequence: readonly string[]
    /** Os que vêm logo depois do anterior da lista; os outros são de outra rota. */
    follows: ReadonlySet<string>
    options: readonly PreviewOption[]
    links: readonly string[]
}
/** Quantos nós a prévia mostra antes do “Ver mais”. */
export const PREVIEW_NODES = 3

export function previewOf(mark: LineMark, line: CampaignLine, tree: PlanTree): LinePreviewContent {
    const forward = line.links.filter((link) => !link.back)
    const node = tree.byId.get(mark.id)!
    const followsOf = (list: readonly string[]) =>
        new Set(
            list.filter((id, i) => {
                const before = new Set(i ? tree.subtreeOf(list[i - 1]!).map((item) => item.id) : [])
                return forward.some((link) => link.to === line.pointOf(id) && before.has(link.from))
            }),
        )
    if (mark.items.length > 1 && !mark.routes) {
        const inside = new Set(mark.items)
        return { kind: "group", sequence: mark.items, follows: followsOf(mark.items), options: [], links: forward.filter((link) => inside.has(link.from) && inside.has(link.to)).map((link) => link.id) }
    }
    const own = new Set(tree.subtreeOf(node.id).map((item) => item.id))
    const inner = forward.filter((link) => own.has(link.from) && own.has(link.to)).map((link) => link.id)
    const leaving = line.links.filter((link) => own.has(link.from) && !own.has(link.to))
    const ends = new Set(line.forks.flatMap((fork) => (own.has(fork.from) && fork.to ? [fork.to] : [])))
    /** Da saída até o reencontro ou o fim da rota, enquanto não houver outra escolha. */
    const trail = (link: LineLink) => {
        const list = [link.id]
        for (let at = link.to; !link.back && !ends.has(at) && line.points.get(at)!.next.length === 1; ) {
            const next = line.points.get(at)!.next[0]!
            list.push(`${at}>${next}`)
            at = next
        }
        return list
    }
    const after = (id: string) => {
        const inside = new Set(tree.subtreeOf(id).map((item) => item.id))
        const next = new Set(forward.flatMap((link) => (inside.has(link.from) && !inside.has(link.to) ? [link.to] : [])))
        return next.size === 1 ? [...next][0]! : null
    }
    const taken = new Set<string>()
    const choices = (node.milestone?.choices ?? []).map((choice): PreviewOption => {
        const entry = choice.targetId && line.pointOf(choice.targetId)
        const link = entry ? leaving.find((item) => item.to === entry) : undefined
        if (link) taken.add(link.id)
        return { id: choice.id, label: choice.text, target: choice.targetId && tree.byId.has(choice.targetId) ? choice.targetId : null, then: entry && !link?.back ? after(choice.targetId!) : null, back: Boolean(link?.back), links: link ? trail(link) : [] }
    })
    const routes = leaving.filter((link) => !taken.has(link.id)).map((link): PreviewOption => ({ id: link.id, label: link.label, target: link.kind === "sequence" ? link.to : link.target, then: link.back ? null : after(link.target), back: link.back, links: trail(link) }))
    const options = choices.length || routes.length > 1 ? [...choices, ...routes] : []
    const sequence = tree.childrenOf(node.id).map((child) => child.id)
    return { kind: "item", sequence, follows: followsOf(sequence), options, links: [...new Set([...inner, ...options.flatMap((option) => option.links)])] }
}

/** Frase do ponto para o leitor de tela. */
export function describeMark(mark: LineMark, line: CampaignLine, tree: PlanTree, stages: ReadonlyMap<string, PlanStage>, { current, issues }: { current: string | null; issues: (id: string) => number }): string {
    const node = tree.byId.get(mark.id)!
    const now = current ? line.pointOf(current) : null
    const text = describeItem(node, tree, stages.get(node.id)!, { current: mark.items.includes(now ?? ""), issues: issues(node.id) })
    const { options, sequence, kind } = previewOf(mark, line, tree)
    const names = options.flatMap((option) => option.label || (option.target ? tree.byId.get(option.target)!.title : []))
    const inside = kind === "item" && sequence.length ? `${sequence.length} ${sequence.length === 1 ? "item" : "itens"} dentro` : ""
    return [text, kind === "group" && `grupo de ${mark.items.length} itens`, inside, options.length > 1 && `${options.length} rotas: ${names.join("; ")}`].filter(Boolean).join(", ")
}

/** O ponto vizinho: para os lados, ao longo da rota; para cima e para baixo, na rota ao lado. */
export function neighborMark(marks: readonly LineMark[], line: CampaignLine, id: string, direction: PlanDirection, scale: number): string | null {
    const from = marks.find((mark) => mark.id === id)
    if (!from) return null
    if (direction === "left" || direction === "right") {
        const side = direction === "right" ? "next" : "prev"
        const holder = new Map(marks.flatMap((mark) => mark.items.map((item) => [item, mark] as const)))
        const seen = new Set<string>()
        let best: LineMark | null = null
        const visit = (list: readonly string[]) => {
            for (const item of list) {
                if (seen.has(item)) continue
                seen.add(item)
                const mark = holder.get(item)
                if (!mark || mark === from) visit(line.points.get(item)![side])
                else if (!best || Math.abs(mark.lane - from.lane) < Math.abs(best.lane - from.lane) || (mark.lane === best.lane && Math.abs(mark.x - from.x) < Math.abs(best.x - from.x))) best = mark
            }
        }
        visit(from.items.flatMap((item) => line.points.get(item)![side]))
        return (best as LineMark | null)?.id ?? null
    }
    const sign = direction === "down" ? 1 : -1
    let best: { id: string; score: number } | null = null
    for (const mark of marks) {
        const ahead = sign * (mark.lane - from.lane)
        if (ahead <= 0) continue
        const score = ahead * LANE * 2 + Math.abs(mark.x - from.x) * scale
        if (!best || score < best.score) best = { id: mark.id, score }
    }
    return best?.id ?? null
}
