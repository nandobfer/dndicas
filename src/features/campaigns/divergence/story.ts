import type { Confidence, UnitState } from "./constants"
import { lineageOf, planGraph, type PlanGraph, type Unit } from "./graph"
import type { DivergenceInput, FactMatch, LivedStep, Night, NightOutcome, PlanBase } from "./types"

/** A história vivida posta sobre o plano (DND-133): que fato foi que item, em que noite e em que situação cada um ficou. Módulo puro. */

export interface LivedUnit {
    /** `null`: marcado como vivido sem uma sessão que o conte. */
    night: Night | null
    outcome: NightOutcome | null
    confidence: Confidence
    by: FactMatch["by"]
}
export interface Story {
    input: DivergenceInput
    graph: PlanGraph
    matches: FactMatch[]
    matchOf: ReadonlyMap<string, FactMatch>
    /** Vividos com certeza. */
    lived: ReadonlyMap<string, LivedUnit>
    /** Os que só a IA ligou a um fato: nunca contam como vividos. */
    likely: ReadonlyMap<string, LivedUnit>
    /** Último resultado confirmado de cada item que não aconteceu. */
    pending: ReadonlyMap<string, { night: Night; outcome: NightOutcome }>
    states: Record<string, UnitState>
    /** Já ficou para trás: o item, ou o lugar onde ele está, aconteceu ou foi pulado. */
    isPast: (unitId: string) => boolean
    steps: LivedStep[]
    outcomes: ReadonlyMap<string, { night: Night; outcome: NightOutcome }>
    /** O plano que valia quando o fato aconteceu: é por ele que se diz o que estava previsto. Sem cópia dele, o de hoje. */
    graphAt: (night: Night | null, fact: NightOutcome | null) => PlanGraph
    /** O plano em que se lê um item: o de hoje ou, se ele já saiu dali, a versão daquela noite que o tinha. Os lugares onde ele estava são os dela. */
    graphOf: (id: string, night: Night, fact: NightOutcome | null) => PlanGraph | undefined
    unitOf: (id: string, night: Night, fact: NightOutcome | null) => Unit | undefined
}

/** A versão do plano em vigor no instante do fato; sem instante, a do fim da sessão. */
export const planAt = (night: Night, at: number | null) => (at === null ? undefined : night.earlier.find((row) => at < row.until)) ?? night

const isFact = ({ outcome }: NightOutcome) => outcome === "happened" || outcome === "improvised"

function matchesOf(input: DivergenceInput, graph: PlanGraph, unitOf: Story["unitOf"]): FactMatch[] {
    const decisions = new Map(input.decisions.matches.map((row) => [row.factId, row]))
    const readings = new Map(input.readings.matches.map((row) => [row.factId, row]))
    return input.nights.flatMap((night) =>
        night.outcomes.filter(isFact).map((outcome): FactMatch => {
            const own = { factId: outcome.id, title: outcome.title, nightId: night.id, stamp: outcome.stamp }
            const decision = decisions.get(outcome.id)
            // O item escolhido pode ter saído do plano depois: basta que a noite o tivesse. Sem ele em lugar nenhum, vale a revisão.
            if (decision && !decision.cleared && (decision.unitId === null || unitOf(decision.unitId, night, outcome))) return { ...own, unitId: decision.unitId, way: decision.way, by: "master", confidence: "sure", why: "", changed: decision.stamp !== outcome.stamp, revision: decision.revision }
            const base = { ...own, changed: false, revision: decision?.revision ?? 0 }
            if (outcome.nodeId) return { ...base, unitId: outcome.nodeId, way: "is", by: "review", confidence: "sure", why: "" }
            const reading = readings.get(outcome.id)
            if (reading?.unitId && graph.units.has(reading.unitId)) return { ...base, unitId: reading.unitId, way: reading.way, by: "ai", confidence: reading.confidence, why: reading.why }
            return { ...base, unitId: null, way: "is", by: "review", confidence: "sure", why: "" }
        }),
    )
}

export function readStory(input: DivergenceInput): Story {
    const graph = planGraph(input.current, input.pieces)
    const { tree, units } = graph
    const outcomes = new Map(input.nights.flatMap((night) => night.outcomes.map((outcome) => [outcome.id, { night, outcome }] as const)))
    const past = new Map<PlanBase, PlanGraph>()
    const read = (plan: PlanBase) => {
        if (!past.has(plan)) past.set(plan, planGraph(plan, [...input.former, ...input.pieces]))
        return past.get(plan)!
    }
    const graphAt = (night: Night | null, fact: NightOutcome | null) => {
        const plan = night && planAt(night, fact?.source.at ?? null).plan
        return plan ? read(plan) : graph
    }
    const graphOf = (id: string, night: Night, fact: NightOutcome | null) =>
        units.has(id) ? graph : [graphAt(night, fact), ...[night, ...night.earlier].flatMap(({ plan }) => (plan ? [read(plan)] : []))].find((then) => then.units.has(id))
    const unitOf = (id: string, night: Night, fact: NightOutcome | null) => graphOf(id, night, fact)?.units.get(id)
    const matches = matchesOf(input, graph, unitOf)
    const matchOf = new Map(matches.map((match) => [match.factId, match]))

    const lived = new Map<string, LivedUnit>()
    const likely = new Map<string, LivedUnit>()
    for (const match of matches) {
        if (!match.unitId || match.way !== "is") continue
        const { night, outcome } = outcomes.get(match.factId)!
        const target = match.confidence === "sure" ? lived : likely
        if (!target.has(match.unitId)) target.set(match.unitId, { night, outcome, confidence: match.confidence, by: match.by })
    }
    const byEntry = new Map(matches.flatMap((match) => (outcomes.get(match.factId)!.outcome.source.entryId ? [[outcomes.get(match.factId)!.outcome.source.entryId!, match] as const] : [])))
    for (const node of input.current.nodes) {
        if (lived.has(node.id) || !node.entryId || !input.lived.has(node.entryId)) continue
        const match = byEntry.get(node.entryId)
        // O mestre disse que aquele fato foi outro item: na comparação, este não aconteceu.
        if (match?.by === "master" && match.unitId !== node.id) continue
        const told = match && outcomes.get(match.factId)
        lived.set(node.id, { night: told?.night ?? null, outcome: told?.outcome ?? null, confidence: "sure", by: "review" })
    }

    const pending = new Map<string, { night: Night; outcome: NightOutcome }>()
    const unknown = new Set<string>()
    for (const night of input.nights) {
        for (const outcome of night.outcomes) {
            if (!outcome.nodeId || lived.has(outcome.nodeId)) continue
            if (outcome.outcome === "postponed" || outcome.outcome === "skipped") pending.set(outcome.nodeId, { night, outcome })
            else if (outcome.outcome === "unknown") unknown.add(outcome.nodeId)
        }
    }
    const finished = new Set(input.nights.flatMap((night) => (night.finished && night.sessionId ? [night.sessionId] : [])))
    const states: Record<string, UnitState> = {}
    for (const { id, nodeId } of units.values()) {
        const line = lineageOf(tree, nodeId)
        // Quem está dentro de uma cena adiada ou pulada foi junto; o que a revisão não citou numa sessão encerrada fica sem registro.
        const kept = pending.get(id)?.outcome.outcome ?? line.flatMap((node) => pending.get(node.id)?.outcome.outcome ?? [])[0]
        states[id] = lived.has(id) ? "lived" : kept === "postponed" || kept === "skipped" ? kept : unknown.has(id) || line.some((node) => finished.has(node.id) || (id !== nodeId && lived.has(node.id) && node.kind !== "chapter")) ? "unknown" : "ahead"
    }
    const gone = (id: string) => states[id] === "lived" || states[id] === "skipped" || finished.has(id)
    const isPast = (unitId: string) => {
        const unit = units.get(unitId)
        return !unit || gone(unitId) || lineageOf(tree, unit.nodeId).some((node) => gone(node.id))
    }

    return { input, graph, matches, matchOf, lived, likely, pending, states, isPast, outcomes, graphAt, graphOf, unitOf, steps: stepsOf(input, graph, matches, lived, graphOf) }
}

/** O caminho vivido, com os improvisos. Uma sessão ou capítulo só aparece quando nada dentro dele conta o que houve. */
function stepsOf({ nights }: DivergenceInput, { tree, units }: PlanGraph, matches: readonly FactMatch[], lived: ReadonlyMap<string, LivedUnit>, graphOf: Story["graphOf"]): LivedStep[] {
    const told = new Set(matches.flatMap((match) => (match.unitId ? [match.unitId] : [])))
    const holders = new Set([...told, ...lived.keys()].flatMap((id) => (units.has(id) ? lineageOf(tree, units.get(id)!.nodeId).flatMap((node) => (node.id === id ? [] : [node.id])) : [])))
    const place = (id: string | null, kind: string | null) => id !== null && ["session", "chapter"].includes(kind ?? "") && holders.has(id)
    const loose = tree.sequence.flatMap((node): LivedStep[] =>
        lived.has(node.id) && !lived.get(node.id)!.night && !holders.has(node.id) ? [{ id: `unit:${node.id}`, nightId: null, unitId: node.id, title: node.title, factId: null, sessionId: null, improvised: false, gone: [] }] : [],
    )
    const byFact = new Map(matches.map((match) => [match.factId, match]))
    const goneOf = (night: Night, row: NightOutcome, unitId: string | null): LivedStep["gone"] => {
        const id = unitId ?? night.sessionId
        if (!id || units.has(id)) return []
        const then = graphOf(id, night, row)
        // Um trecho aparece no item onde estava escrito.
        if (then) return lineageOf(then.tree, then.units.get(id)!.nodeId).map(({ id, kind, title }) => ({ id, kind, title }))
        return unitId ? [{ id, kind: row.kind ?? "scene", title: row.title }] : []
    }
    return [
        ...loose,
        ...nights.flatMap((night) => {
            const rows = night.outcomes.filter(isFact)
            const inner = rows.some((row) => row.kind !== "session")
            return rows
                .filter((row) => !(row.kind === "session" && inner) && !place(row.nodeId, row.kind))
                .map((row, i) => ({ row, i }))
                .sort((a, b) => (a.row.source.at ?? Infinity) - (b.row.source.at ?? Infinity) || a.i - b.i)
                .map(({ row }): LivedStep => {
                    const match = byFact.get(row.id)!
                    const unitId = match.confidence === "sure" && match.way === "is" ? match.unitId : null
                    return { id: row.id, nightId: night.id, unitId, title: row.title, factId: row.id, sessionId: night.sessionId, improvised: unitId === null, gone: goneOf(night, row, unitId) }
                })
        }),
    ]
}
