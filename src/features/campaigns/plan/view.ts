import { PLAN_KIND_LABELS, type PlanKind } from "./constants"
import { ENTRY_LINK_PREFIX } from "../journal/links"
import type { PlanBox, PlanLayout, PlanLine } from "./layout"
import type { PlanArc, PlanBlock } from "./schema"
import { planTree, type PlanTree } from "./tree"
import type { PlanContent, PlanFactDto, PlanNode } from "./types"

/** O que a tela mostra do plano (DND-126): estados, níveis de zoom, filtro e vizinhança. Módulo puro. */

export type PlanStage = "lived" | "prepared" | "suggested"
export const PLAN_STAGE_LABELS: Record<PlanStage, string> = { lived: "Aconteceu", prepared: "Preparado", suggested: "Sugerido" }

/** As entradas do diário marcadas como acontecidas: os fatos do plano na tela, ou o conjunto que o servidor leu. */
export type LivedEntries = Pick<ReadonlyMap<string, unknown>, "has">
/** Só a ligação não basta: o mestre pode desmarcar a entrada e manter o vínculo. */
export const hasHappened = (node: Pick<PlanNode, "entryId"> | undefined, lived: LivedEntries) => Boolean(node?.entryId && lived.has(node.entryId))

/** "Aconteceu" vale enquanto a entrada ligada estiver marcada assim no diário; desmarcada, o item volta à intenção do mestre. */
export const stageOf = (node: Pick<PlanNode, "entryId" | "status">, lived: LivedEntries): PlanStage => (hasHappened(node, lived) ? "lived" : node.status)

/** O traço de uma ligação é o do trecho menos certo. */
export const lineStage = (from: PlanStage, to: PlanStage): PlanStage => (from === "suggested" || to === "suggested" ? "suggested" : from === "prepared" || to === "prepared" ? "prepared" : "lived")

export const PLAN_LEVELS = ["far", "medium", "near", "detail"] as const
export type PlanLevel = (typeof PLAN_LEVELS)[number]
/** Zoom em que cada nível começa. */
const STARTS = [0, 0.28, 0.62, 0.95]
const MARGIN = 0.08
const SHOWN: Record<PlanLevel, readonly PlanKind[]> = {
    far: ["chapter"],
    medium: ["chapter", "session", "milestone"],
    near: ["chapter", "session", "milestone", "scene"],
    detail: ["chapter", "session", "milestone", "scene", "event"],
}
export const kindsAt = (level: PlanLevel) => SHOWN[level]

/** Nível do zoom, com margem: no limite entre dois níveis, fica o que já estava. */
export function planLevel(zoom: number, previous?: PlanLevel): PlanLevel {
    const at = (value: number) => STARTS.findLastIndex((start) => value >= start)
    const index = Math.max(0, at(zoom))
    if (!previous) return PLAN_LEVELS[index]!
    const before = PLAN_LEVELS.indexOf(previous)
    if (index > before) return PLAN_LEVELS[Math.max(before, at(zoom / (1 + MARGIN)))]!
    if (index < before) return PLAN_LEVELS[Math.min(before, Math.max(0, at(zoom * (1 + MARGIN))))]!
    return previous
}

/** Zoom de foco por tipo: sempre dentro do nível em que o item e o que há nele aparecem. */
export const FOCUS_ZOOM: Record<PlanKind, { min: number; max: number }> = {
    chapter: { min: 0.36, max: 0.58 },
    session: { min: 0.7, max: 0.88 },
    milestone: { min: 0.8, max: 0.88 },
    scene: { min: 1.08, max: 1.2 },
    event: { min: 1.15, max: 1.2 },
}

/** Quem aparece no nível: o próprio item ou quem o contém. */
export function shownAt(id: string, shown: ReadonlySet<string>, byId: ReadonlyMap<string, PlanNode>): string | null {
    for (let node = byId.get(id); node; node = byId.get(node.parentId ?? "")) if (shown.has(node.id)) return node.id
    return null
}

/** Ligações do nível: as pontas sobem até quem está visível, sem repetir nem virar uma volta em si. */
export function visibleLines(lines: readonly PlanLine[], shown: ReadonlySet<string>, byId: ReadonlyMap<string, PlanNode>): PlanLine[] {
    const nested = (a: string, b: string) => {
        for (let node = byId.get(byId.get(b)?.parentId ?? ""); node; node = byId.get(node.parentId ?? "")) if (node.id === a) return true
        return false
    }
    const result = new Map<string, PlanLine>()
    for (const line of lines) {
        const from = shownAt(line.from, shown, byId)
        const to = shownAt(line.to, shown, byId)
        if (!from || !to || from === to || nested(from, to) || nested(to, from)) continue
        const key = `${from}>${to}`
        const known = result.get(key)
        if (!known || (known.kind === "sequence" && line.kind !== "sequence")) result.set(key, from === line.from && to === line.to ? line : { ...line, id: key, from, to, label: "" })
    }
    return [...result.values()]
}

const LINKED = new RegExp(`\\]\\(${ENTRY_LINK_PREFIX}(?:[a-z-]+:)?([a-f0-9]{24})\\)`, "g")
/** O que o capítulo preparado cita (DND-129): quem cada bloco nomeia e os links dos textos. */
export const briefEntries = (brief: readonly PlanBlock[] = []): string[] => brief.flatMap((block) => [block, ...block.ways].flatMap((part) => [...(part.entryId ? [part.entryId] : []), ...[...part.text.matchAll(LINKED)].map((match) => match[1]!)]))

/** Toda entrada do diário que o item cita ou em que ele aconteceu. */
export const entriesOf = (node: Pick<PlanNode, "involved" | "entryId" | "milestone" | "brief">): string[] => [
    ...new Set([...node.involved, ...(node.entryId ? [node.entryId] : []), ...[...(node.milestone?.conditions ?? []), ...(node.milestone?.choices ?? []), ...(node.milestone?.consequences ?? [])].flatMap((item) => item.entryIds), ...briefEntries(node.brief)]),
]

/** De quem é o arco, quem participa e onde os marcos dele aconteceram. */
export const arcEntries = (arc: Pick<PlanArc, "ownerEntryId" | "involved" | "steps">): string[] => [...new Set([...(arc.ownerEntryId ? [arc.ownerEntryId] : []), ...(arc.involved ?? []), ...(arc.steps ?? []).flatMap((step) => step.entryId ?? [])])]

export interface PlanSummary {
    /** Quantos itens de cada tipo há lá dentro. */
    counts: Partial<Record<PlanKind, number>>
    /** Quem mais aparece ali, contando o próprio item. */
    cast: string[]
}

/** O que cada lugar resume de tudo o que contém: é o que se lê de longe. */
export function planSummaries(tree: PlanTree): Map<string, PlanSummary> {
    const counts = new Map<string, PlanSummary["counts"]>()
    const cast = new Map<string, Map<string, number>>()
    for (const node of tree.sequence) {
        const involved = [...new Set([...node.involved, ...entriesOf({ ...node, entryId: null })])]
        for (const holder of [node, ...tree.ancestorsOf(node.id)]) {
            const count = counts.get(holder.id) ?? {}
            if (holder !== node) count[node.kind] = (count[node.kind] ?? 0) + 1
            counts.set(holder.id, count)
            const people = cast.get(holder.id) ?? new Map<string, number>()
            for (const id of involved) people.set(id, (people.get(id) ?? 0) + 1)
            cast.set(holder.id, people)
        }
    }
    return new Map(tree.sequence.map(({ id }) => [id, { counts: counts.get(id)!, cast: [...cast.get(id)!].sort((a, b) => b[1] - a[1]).map(([entry]) => entry) }]))
}

/** Frase do item para o leitor de tela. */
export function describeItem(node: PlanNode, tree: PlanTree, stage: PlanStage, { current = false, issues = 0 } = {}): string {
    const parent = node.parentId ? tree.byId.get(node.parentId) : undefined
    return [`${PLAN_KIND_LABELS[node.kind]} ${node.title}`, parent && `em ${parent.title}`, PLAN_STAGE_LABELS[stage], current && "momento atual", issues > 0 && `${issues} ${issues === 1 ? "aviso" : "avisos"}`].filter(Boolean).join(", ")
}

export interface PlanFilter {
    /** Itens que têm relação com a entidade. */
    matches: ReadonlySet<string>
    /** Os mesmos itens e os lugares onde estão: a lista esconde o resto. */
    kept: ReadonlySet<string>
}

export function filterPlan(content: Pick<PlanContent, "nodes">, facts: ReadonlyMap<string, PlanFactDto>, entity: string): PlanFilter {
    const tree = planTree(content)
    const matches = new Set(content.nodes.filter((node) => entriesOf(node).includes(entity) || (node.entryId && facts.get(node.entryId)?.refs.includes(entity))).map((node) => node.id))
    return { matches, kept: new Set([...matches].flatMap((id) => [id, ...tree.ancestorsOf(id).map((node) => node.id)])) }
}

/** Fatos do diário que nenhum item do plano conta. */
export function looseFacts(content: Pick<PlanContent, "nodes">, facts: readonly PlanFactDto[]): PlanFactDto[] {
    const placed = new Set(content.nodes.map((node) => node.entryId))
    return facts.filter((fact) => !placed.has(fact.entryId))
}

/** A sessão em que a história está, se ainda não aconteceu, ou a próxima da ordem narrativa. */
export function nextSession(content: PlanContent, lived: LivedEntries): PlanNode | null {
    const tree = planTree(content)
    const open = (node: PlanNode) => node.kind === "session" && stageOf(node, lived) !== "lived"
    const current = content.currentNodeId ? tree.byId.get(content.currentNodeId) : undefined
    if (!current) return tree.sequence.find(open) ?? null
    const holder = [current, ...tree.ancestorsOf(current.id)].find((node) => node.kind === "session")
    if (holder && open(holder)) return holder
    return tree.sequence.slice(tree.positionOf(current.id) + 1).find(open) ?? null
}

export type PlanDirection = "left" | "right" | "up" | "down"
/** O cabeçalho do item: descer dele leva ao que está dentro, e subir volta a quem o contém. */
const anchor = (box: PlanBox) => ({ x: box.x + box.width / 2, y: box.y + Math.min(box.height, 48) / 2 })

/** O item visível mais próximo numa direção. Para os lados, quem está dentro do outro não conta como vizinho. */
export function neighborOf(layout: Pick<PlanLayout, "boxes">, shown: readonly PlanNode[], from: string, direction: PlanDirection): string | null {
    const start = layout.boxes.get(from)
    if (!start) return null
    const origin = anchor(start)
    const horizontal = direction === "left" || direction === "right"
    const sign = direction === "right" || direction === "down" ? 1 : -1
    const inside = (a: PlanBox, b: PlanBox) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
    let best: { id: string; score: number } | null = null
    for (const node of shown) {
        const box = layout.boxes.get(node.id)!
        if (node.id === from || (horizontal && (inside(box, start) || inside(start, box)))) continue
        const point = anchor(box)
        const ahead = sign * (horizontal ? point.x - origin.x : point.y - origin.y)
        if (ahead <= 1) continue
        const aside = Math.abs(horizontal ? point.y - origin.y : point.x - origin.x)
        const score = ahead + aside * 2
        if (!best || score < best.score) best = { id: node.id, score }
    }
    return best?.id ?? null
}
