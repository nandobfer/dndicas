import type { Confidence, Impact, Relevance } from "./constants"
import { holderOf, reachableFrom } from "./graph"
import type { Story } from "./story"
import type { Affected, ChainStep, EffectReading } from "./types"

/** Até onde uma mudança chega no que ainda não foi jogado (DND-133), guardando a cadeia que levou até lá. Módulo puro. */

export interface Start {
    unitId: string
    chain: ChainStep[]
    why?: { text: string; confidence: Confidence }
    /** `false`: para aqui, sem seguir para quem depende dele. */
    follow: boolean
}

/** Quem usa diretamente este item: o que o exige e as sessões que o preveem. */
function usersOf({ graph }: Story, unitId: string): { unitId: string; how: string }[] {
    return [...(graph.needing.get(unitId) ?? []).map(({ unitId, group }) => ({ unitId, how: group.mode === "any" && group.nodeIds.length > 1 ? "aceita como uma das opções" : "depende de" })), ...(graph.coveredBy.get(unitId) ?? []).map((id) => ({ unitId: id, how: "prevê" }))]
}

export function startsFrom(story: Story, unitId: string, { next = false, self = false }: { next?: boolean; self?: boolean } = {}): Start[] {
    const { graph } = story
    const unit = graph.units.get(unitId)
    if (!unit) return []
    const origin: ChainStep = { unitId, title: unit.title, how: "" }
    if (self) return [{ unitId, chain: [origin], follow: true }]
    const step = (id: string, how: string): Start => ({ unitId: id, chain: [origin, { unitId: id, title: graph.units.get(id)!.title, how }], follow: true })
    // O que vem depois só sente a mudança do vizinho: seguir a ordem inteira marcaria a campanha toda.
    const after = next ? (graph.next.get(unitId) ?? []).map((id) => ({ ...step(id, "vem depois de"), follow: false })) : []
    return [...usersOf(story, unitId).map((user) => step(user.unitId, user.how)), ...after]
}

/** Quem cita a entidade que mudou, por um único salto, e quem depende expressamente dele. */
export const startsFromEntry = ({ graph }: Story, entryId: string, title: string): Start[] =>
    (graph.citing.get(entryId) ?? []).map((id) => ({ unitId: id, chain: [{ unitId: null, title, how: "" }, { unitId: id, title: graph.units.get(id)!.title, how: "cita" }], follow: true }))

export const startsFromReadings = ({ graph }: Story, readings: readonly EffectReading[], title: string): Start[] =>
    readings.flatMap((reading) => {
        const unit = graph.units.get(reading.unitId)
        return unit ? [{ unitId: unit.id, chain: [{ unitId: null, title, how: "" }, { unitId: unit.id, title: unit.title, how: "é afetado por" }], why: { text: reading.why, confidence: reading.confidence }, follow: false }] : []
    })

/** Só o que ainda não foi jogado, cada item uma vez, pela cadeia mais curta. Um ciclo para no primeiro repetido. */
export function affectedBy(story: Story, starts: readonly Start[]): Affected[] {
    const { graph } = story
    const found = new Map<string, Affected>()
    // A causa não é afetada por si mesma, a não ser quando é dela que se fala.
    const own = new Set(starts.flatMap((start) => (start.chain.length === 1 ? [start.unitId] : [])))
    const expanded = new Set(starts.flatMap(({ chain: [origin] }) => (origin!.unitId && !own.has(origin!.unitId) ? [origin!.unitId] : [])))
    const queue = [...starts]
    for (const { unitId, chain, why, follow } of queue) {
        const unit = graph.units.get(unitId)
        if (!unit || story.isPast(unitId)) continue
        const known = found.get(unitId)
        if (known) {
            if (why && !known.why) known.why = why
        } else if (!expanded.has(unitId))
            found.set(unitId, {
                unitId,
                kind: unit.kind,
                title: unit.title,
                impact: unit.prepared ? "review" : "context",
                direct: chain.length <= 2,
                chain,
                ...(why ? { why } : {}),
                placeId: (holderOf(graph.tree, unit.nodeId, "session") ?? holderOf(graph.tree, unit.nodeId, "chapter"))?.id ?? unit.nodeId,
            })
        if (!follow || expanded.has(unitId)) continue
        expanded.add(unitId)
        for (const user of usersOf(story, unitId)) if (!expanded.has(user.unitId)) queue.push({ unitId: user.unitId, chain: [...chain, { unitId: user.unitId, title: graph.units.get(user.unitId)!.title, how: user.how }], follow: true })
    }
    return [...found.values()].sort((a, b) => graph.tree.positionOf(graph.units.get(a.unitId)!.nodeId) - graph.tree.positionOf(graph.units.get(b.unitId)!.nodeId))
}

export const impactOf = (affected: readonly Affected[]): Impact => (affected.some((row) => row.impact === "review") ? "review" : affected.length ? "context" : "none")

/** Quanto a história pesa sobre isto, esteja ou não preparado: marcos, escolhas, arcos e quanto depende dali. */
export function relevanceOf(story: Story, unitIds: readonly (string | null)[], affected: readonly Affected[]): Relevance {
    const { graph } = story
    const units = unitIds.flatMap((id) => (id && graph.units.get(id)) || [])
    const users = new Map([...graph.units.keys()].map((id) => [id, usersOf(story, id).map((user) => user.unitId)]))
    const depending = new Set([...units.flatMap((unit) => [...reachableFrom(unit.id, users)]), ...affected.map((row) => row.unitId)])
    const turning = (id: string) => graph.units.get(id)?.kind === "milestone"
    if (units.some((unit) => unit.kind === "milestone" || unit.kind === "chapter") || [...depending].some(turning) || depending.size >= 5) return "high"
    return depending.size || units.some((unit) => unit.kind === "session" || unit.piece?.important || unit.node?.arcIds.length) ? "medium" : "low"
}
