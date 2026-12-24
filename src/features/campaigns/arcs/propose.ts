import { durationText } from "./calendar"
import { ARC_LIMITS as L } from "./constants"
import { clockState, decidedEvents, dueUnits, elapsed, rankOf, runClock, unitAt, type ClockEvent } from "./clocks"
import type { Clock, Proposal, StoryInput, StoryMove, Trigger } from "./types"

/**
 * O que o mestre tem para decidir (DND-141). Nada disto é gravado: é refeito a cada leitura a partir do tempo, dos fatos e do que já foi
 * decidido. Cada proposta tem uma chave estável, e a decisão fica com ela. Módulo puro.
 */
const NONE = { triggerId: null, unit: null, factId: null, moveId: null, quote: "", confidence: null, playId: null, hours: null, current: null, certainty: "exact" as const, effects: [] }
export const segmentsText = (count: number) => `${Math.abs(count)} ${Math.abs(count) === 1 ? "segmento" : "segmentos"}`
export const moveText = (delta: number) => `${delta < 0 ? "recua" : "avança"} ${segmentsText(delta)}`

/** As decisões que ainda valem, por chave. Uma adiada volta quando a hora dela chega. */
function held(moves: readonly StoryMove[], now: number) {
    return new Set(moves.flatMap((move) => (move.active && !(move.verdict === "postponed" && move.until !== null && now >= move.until) ? [move.key] : [])))
}

type Candidate = ClockEvent & Pick<Proposal, "kind" | "source" | "why"> & Partial<Proposal>

function candidatesOf(clock: Clock, input: StoryInput, now: number, taken: ReadonlySet<string>): Candidate[] {
    const { spans, facts, moves, dates, readings } = input
    const event = (key: string, source: Proposal["source"], at: number, order: number, delta: number) => ({ key, source, at, order, delta, rank: rankOf(source), decided: false as const, kind: "move" as const })
    // Uma entrada escrita ao mover este relógio não move ele de novo.
    const own = new Set(moves.flatMap((move) => (move.clockId === clock.id && move.entryId ? [move.entryId] : [])))
    const out = clock.triggers.flatMap((trigger): Candidate[] => {
        const base = `${clock.id}:${trigger.id}`
        if (trigger.kind === "time") {
            const due = dueUnits(trigger, spans)
            const out: Candidate[] = []
            for (let unit = 1; unit <= due && out.length < L.units; unit++) {
                const key = `time:${base}:${unit}`
                if (!taken.has(key)) out.push({ ...event(key, "time", unitAt(trigger, spans, unit), unit, trigger.step), triggerId: trigger.id, unit, why: `Passaram ${durationText(due * trigger.every)} desde que o gatilho começou a contar. A cada ${durationText(trigger.every)}, ${moveText(trigger.step)}: esta é a ${unit}ª vez.` })
            }
            return out
        }
        if (trigger.kind === "clock") {
            const other = input.clocks.find((row) => row.id === trigger.clockId)
            const key = `clock:${base}`
            const done = other && other.id !== clock.id ? clockState(other, moves).completedAt : null
            return done === null || taken.has(key) ? [] : [{ ...event(key, "clock", done, 0, trigger.step), triggerId: trigger.id, why: `“${other!.title}” completou. Quando isso acontece, ${moveText(trigger.step)}.` }]
        }
        const known = new Set(trigger.known)
        return readings.triggers.flatMap((reading): Candidate[] => {
            const fact = facts.get(reading.factId)
            const key = `fact:${base}:${reading.factId}`
            if (reading.clockId !== clock.id || reading.triggerId !== trigger.id || !fact || known.has(fact.id) || own.has(fact.id) || taken.has(key)) return []
            const at = dates.find((date) => date.entryId === fact.id && date.start !== null)?.start ?? now
            return [{ ...event(key, "fact", at, fact.createdAt, trigger.step), triggerId: trigger.id, factId: fact.id, quote: reading.quote, confidence: reading.confidence, why: `${reading.why} Gatilho: “${trigger.text}”, ${moveText(trigger.step)}.` }]
        })
    })
    if (clock.deadline !== null && now >= clock.deadline) {
        const key = `deadline:${clock.id}:${clock.deadline}`
        if (!taken.has(key)) out.push({ ...event(key, "deadline", clock.deadline, 0, clock.segments), kind: "deadline", why: "O prazo venceu antes de o relógio completar. Complete agora ou marque outro prazo." })
    }
    return out
}

/** Por que um movimento aceito perdeu a base. Nulo: continua valendo. */
function lost(move: StoryMove, trigger: Trigger | undefined, input: StoryInput): string | null {
    // Gatilho trocado ou apagado: o que já foi aceito com ele fica como está.
    if (!trigger) return null
    if (trigger.kind === "time" && move.unit !== null) {
        const due = dueUnits(trigger, input.spans)
        return due < move.unit ? `O tempo foi corrigido: agora o gatilho venceu ${due} ${due === 1 ? "vez" : "vezes"}, e a ${move.unit}ª já estava contada.` : null
    }
    if (trigger.kind === "fact" && move.factId) return input.facts.has(move.factId) ? null : "O fato que moveu o relógio não está mais marcado como acontecido no diário."
    if (trigger.kind === "clock") {
        const other = input.clocks.find((row) => row.id === trigger.clockId)
        return other && clockState(other, input.moves).completedAt === null ? `“${other.title}” não está mais completo.` : null
    }
    return null
}

function revertsOf(clock: Clock, input: StoryInput, now: number, taken: ReadonlySet<string>): Proposal[] {
    const triggers = new Map(clock.triggers.map((trigger) => [trigger.id, trigger]))
    const wrong = input.moves
        .filter((move) => move.active && move.verdict === "accepted" && move.clockId === clock.id && !taken.has(`revert:${move.id}`))
        .flatMap((move) => {
            const why = lost(move, triggers.get(move.triggerId ?? ""), input)
            return why ? [{ move, why }] : []
        })
        .sort((a, b) => (b.move.unit ?? 0) - (a.move.unit ?? 0) || b.move.at - a.move.at)
    let events = decidedEvents(clock, input.moves)
    let from = runClock(clock, events).value
    return wrong.map(({ move, why }) => {
        events = events.filter((event) => event.key !== move.key)
        const to = runClock(clock, events).value
        const proposal: Proposal = { ...NONE, key: `revert:${move.id}`, kind: "revert", source: "revert", clockId: clock.id, arcId: clock.arcId, moveId: move.id, delta: to - from, at: now, from, to, completes: false, why, effects: move.entryId ? ["A entrada do diário deste movimento continua lá. Confira se ela ainda vale."] : [] }
        from = to
        return proposal
    })
}

function clockProposals(clock: Clock, input: StoryInput, now: number, taken: ReadonlySet<string>): Proposal[] {
    const candidates = candidatesOf(clock, input, now, taken)
    const { steps } = runClock(clock, [...decidedEvents(clock, input.moves), ...candidates])
    const followers = input.clocks.filter((other) => other.id !== clock.id && other.triggers.some((trigger) => trigger.kind === "clock" && trigger.clockId === clock.id))
    return candidates.flatMap((candidate): Proposal[] => {
        const step = steps.get(candidate.key)
        // Fora do limite, ele não muda nada: não há o que decidir.
        if (!step) return []
        const { rank: _rank, order: _order, decided: _decided, ...rest } = candidate
        const completes = step.to === clock.segments
        const effects = completes ? [...(clock.effect ? [`Completa o relógio: ${clock.effect}`] : ["Completa o relógio."]), ...followers.map((other) => `Pode mover “${other.title}”.`)] : []
        return [{ ...NONE, ...rest, clockId: clock.id, arcId: clock.arcId, from: step.from, to: step.to, completes, effects }]
    })
}

function timeProposals({ readings, spans, plays, facts }: StoryInput, now: number, taken: ReadonlySet<string>): Proposal[] {
    return readings.times.flatMap((reading): Proposal[] => {
        const key = `reading:${reading.playId}:${reading.hours ?? "x"}`
        const span = spans.find((row) => row.playId === reading.playId)
        if (taken.has(key) || !plays.some((play) => play.id === reading.playId)) return []
        // O que o mestre escreveu depois da leitura já é a resposta dele.
        if (span && (span.hours === reading.hours || reading.hours === null || (span.hours !== null && span.updatedAt >= reading.createdAt))) return []
        const current = span?.hours ?? null
        const effects = current === null ? [] : [`Hoje a sessão conta ${durationText(current)}. O valor é trocado, não somado.`]
        return [{ ...NONE, key, kind: "time", source: "reading", clockId: null, arcId: null, playId: reading.playId, hours: reading.hours, current, certainty: reading.certainty, factId: reading.factId && facts.has(reading.factId) ? reading.factId : null, delta: 0, at: now, from: 0, to: 0, completes: false, quote: reading.quote, confidence: reading.confidence, why: reading.why, effects }]
    })
}

/** Tudo o que espera o mestre, primeiro o tempo, que muda o resto, e depois em ordem de data. */
export function propose(input: StoryInput): Proposal[] {
    const now = elapsed(input.spans)
    const taken = held(input.moves, now)
    const moves = input.clocks.flatMap((clock) => clockProposals(clock, input, now, taken))
    return [
        ...timeProposals(input, now, taken),
        ...input.clocks.flatMap((clock) => revertsOf(clock, input, now, taken)),
        ...moves.sort((a, b) => a.at - b.at || rankOf(a.source) - rankOf(b.source) || (a.unit ?? 0) - (b.unit ?? 0) || (a.key < b.key ? -1 : 1)),
    ].slice(0, L.review)
}

/**
 * O que não pode ser aceito junto: mudar o tempo refaz as contas de todos; no mesmo relógio, avançar e recuar, corrigir ou completar pelo
 * prazo dependem da ordem em que o mestre decide.
 */
export function conflictOf(chosen: readonly Proposal[]): string | null {
    if (chosen.length < 2) return null
    if (chosen.some((row) => row.kind === "time")) return "Aceite o tempo primeiro: ele muda as contas dos relógios."
    const clocks = Map.groupBy(chosen, (row) => row.clockId)
    for (const rows of clocks.values()) {
        const mixed = new Set(rows.map((row) => (row.kind === "move" ? Math.sign(row.delta) : row.kind)))
        if (mixed.size > 1) return "Há propostas opostas para o mesmo relógio. Decida uma de cada vez."
    }
    return null
}

/** Partidas jogadas desde a última vez que algo mexeu no arco. */
export const playsSince = (plays: StoryInput["plays"], last: number | null) => plays.filter((play) => last === null || play.startedAt > last).length
