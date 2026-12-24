import type { PlanContent } from "../plan/types"
import type { ArcDto, ArcsDto, ArcStepDto, ClockDto } from "./dto"
import { ARC_LIMITS as L } from "./constants"
import { decidedEvents, runClock } from "./clocks"
import { playsSince } from "./propose"
import type { StoryInput, StoryMove } from "./types"

/** Como os arcos do plano estão, cruzados com o que foi vivido (DND-141). Módulo puro. */
export function readArcs(content: Pick<PlanContent, "arcs" | "nodes">, { moves, facts, plays, clocks }: Pick<StoryInput, "moves" | "facts" | "plays" | "clocks">): ArcDto[] {
    const accepted = moves.filter((move) => move.active && move.verdict === "accepted")
    const byKey = new Map(accepted.map((move) => [move.key, move]))
    const lived = new Map(content.nodes.flatMap((node) => (node.entryId && facts.has(node.entryId) ? [[node.id, node.entryId] as const] : [])))
    const clocked = new Map(clocks.map((clock) => [clock.id, clock.arcId]))
    const arcOf = (move: StoryMove) => (move.clockId ? (clocked.get(move.clockId) ?? move.arcId) : move.arcId)
    return content.arcs.map((arc) => {
        const steps = (arc.steps ?? []).map((step): ArcStepDto => {
            // A mesma regra do plano: o vínculo só conta enquanto a entrada estiver marcada como acontecida.
            const linked = step.entryId && facts.has(step.entryId) ? step.entryId : (lived.get(step.nodeId ?? "") ?? null)
            const mark = byKey.get(`step:${arc.id}:${step.id}`)
            const marked = Boolean(mark?.factId && facts.has(mark.factId))
            return { ...step, reached: Boolean(linked) || marked, factId: linked ?? (marked ? mark!.factId : null), marked }
        })
        const end = byKey.get(`arc:${arc.id}`)
        const last = accepted.reduce<number | null>((latest, move) => (arcOf(move) === arc.id ? Math.max(latest ?? 0, move.createdAt) : latest), null)
        const still = playsSince(plays, last)
        return {
            id: arc.id,
            title: arc.title,
            color: arc.color,
            summary: arc.summary,
            kind: arc.kind ?? "main",
            ownerEntryId: arc.ownerEntryId ?? null,
            motivation: arc.motivation ?? "",
            stakes: arc.stakes ?? "",
            background: arc.background ?? "",
            involved: arc.involved ?? [],
            opportunities: arc.opportunities ?? [],
            steps,
            ending: end?.outcome ? { moveId: end.id, outcome: end.outcome, note: end.note, entryId: end.entryId, at: end.at } : null,
            idle: !end?.outcome && still >= L.idlePlays ? still : null,
            items: content.nodes.filter((node) => node.arcIds.includes(arc.id)).length,
        }
    })
}

export const readClocks = ({ clocks, moves }: Pick<StoryInput, "clocks" | "moves">): ClockDto[] =>
    clocks.map((clock) => {
        const events = decidedEvents(clock, moves)
        const { value, completedAt } = runClock(clock, events)
        return { ...clock, value, completedAt, events }
    })

/** O que o resumo da Visão geral conta. */
export function arcsSummary({ arcs, clocks, spans, proposals }: Pick<ArcsDto, "arcs" | "clocks" | "spans" | "proposals">) {
    return {
        open: arcs.filter((arc) => !arc.ending).length,
        idle: arcs.filter((arc) => arc.idle !== null),
        running: clocks.filter((clock) => clock.completedAt === null).length,
        unknown: spans.filter((span) => span.hours === null).length,
        review: proposals.length,
    }
}
