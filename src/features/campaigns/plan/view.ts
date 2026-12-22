import type { PlanKind } from "./constants"
import type { PlanBox, PlanLayout, PlanLine } from "./layout"
import { planTree } from "./tree"
import type { PlanContent, PlanFactDto, PlanNode } from "./types"

/** O que a tela mostra do plano (DND-126): estados, níveis de zoom, filtro e vizinhança. Módulo puro. */

export type PlanStage = "lived" | "prepared" | "suggested"
export const PLAN_STAGE_LABELS: Record<PlanStage, string> = { lived: "Aconteceu", prepared: "Preparado", suggested: "Sugerido" }

/** "Aconteceu" vale enquanto a entrada ligada estiver publicada; despublicada, o item volta à intenção do mestre. */
export const stageOf = (node: Pick<PlanNode, "entryId" | "status">, facts: Pick<ReadonlyMap<string, unknown>, "has">): PlanStage => (node.entryId && facts.has(node.entryId) ? "lived" : node.status)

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

/** Toda entrada do diário que o item cita ou em que ele aconteceu. */
export const entriesOf = (node: Pick<PlanNode, "involved" | "entryId" | "milestone">): string[] => [
    ...new Set([...node.involved, ...(node.entryId ? [node.entryId] : []), ...[...(node.milestone?.conditions ?? []), ...(node.milestone?.choices ?? []), ...(node.milestone?.consequences ?? [])].flatMap((item) => item.entryIds)]),
]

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

/** Fatos publicados que nenhum item do plano conta. */
export function looseFacts(content: Pick<PlanContent, "nodes">, facts: readonly PlanFactDto[]): PlanFactDto[] {
    const placed = new Set(content.nodes.map((node) => node.entryId))
    return facts.filter((fact) => !placed.has(fact.entryId))
}

/** A sessão em que a história está, se ainda não aconteceu, ou a próxima da ordem narrativa. */
export function nextSession(content: PlanContent, lived: Pick<ReadonlyMap<string, unknown>, "has">): PlanNode | null {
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
