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

/** Como o relógio fica se exatamente estas propostas forem aceitas: a conta da tela é a mesma do servidor. */
export function outcomeOf(clock: Pick<Clock, "segments">, decided: readonly ClockEvent[], chosen: readonly Proposal[]): Pick<Proposal, "from" | "to" | "completes"> {
    const gone = new Set(chosen.flatMap((row) => (row.kind === "revert" && row.moveId ? [row.moveId] : [])))
    // Entre datas iguais, uma decisão nova vem depois das que já valiam.
    const added = chosen.flatMap((row): ClockEvent[] => (row.kind === "move" || row.kind === "deadline" ? [{ key: row.key, at: row.at, rank: rankOf(row.source), order: row.unit ?? Number.MAX_SAFE_INTEGER, delta: row.delta, decided: true }] : []))
    const from = runClock(clock, decided).value
    const to = runClock(clock, [...decided.filter((event) => !event.moveId || !gone.has(event.moveId)), ...added]).value
    return { from, to, completes: to === clock.segments && from < clock.segments }
}
/** O que mais acontece quando um relógio completa. */
export const completionEffects = (clock: Pick<Clock, "id" | "effect">, clocks: readonly Pick<Clock, "id" | "title" | "triggers">[]) => [
    clock.effect ? `Completa o relógio: ${clock.effect}` : "Completa o relógio.",
    ...clocks.filter((other) => other.id !== clock.id && other.triggers.some((trigger) => trigger.kind === "clock" && trigger.clockId === clock.id)).map((other) => `Pode mover “${other.title}”.`),
]

/** Por que um movimento aceito perdeu a base. Nulo: continua valendo. */
function lost(move: StoryMove, trigger: Trigger | undefined, input: StoryInput, now: number): string | null {
    // O prazo aceito é o da decisão: outro prazo marcado depois não a muda.
    if (move.source === "deadline") return now < move.at ? "O tempo foi corrigido: o prazo que completou o relógio ainda não venceu." : null
    // Gatilho trocado ou apagado: o que já foi aceito com ele fica como está.
    if (!trigger) return null
    if (trigger.kind === "time" && move.unit !== null) {
        const due = dueUnits(trigger, input.spans)
        return due < move.unit ? `O tempo foi corrigido: agora o gatilho venceu ${due} ${due === 1 ? "vez" : "vezes"}, e a ${move.unit}ª já estava contada.` : null
    }
    if (trigger.kind === "fact" && move.factId) {
        if (!input.facts.has(move.factId)) return "O fato que moveu o relógio não está mais marcado como acontecido no diário."
        return input.readings.unmatched.some((row) => row.triggerId === trigger.id && row.factId === move.factId) ? "O texto do fato mudou e, lido de novo, não atende mais ao gatilho." : null
    }
    if (trigger.kind === "clock") {
        const other = input.clocks.find((row) => row.id === trigger.clockId)
        return other && clockState(other, input.moves).completedAt === null ? `“${other.title}” não está mais completo.` : null
    }
    return null
}

function revertsOf(clock: Clock, input: StoryInput, now: number, taken: ReadonlySet<string>): Proposal[] {
    const triggers = new Map(clock.triggers.map((trigger) => [trigger.id, trigger]))
    const decided = decidedEvents(clock, input.moves)
    return input.moves
        .filter((move) => move.active && move.verdict === "accepted" && move.clockId === clock.id && !taken.has(`revert:${move.id}`))
        .flatMap((move) => {
            const why = lost(move, triggers.get(move.triggerId ?? ""), input, now)
            return why ? [{ move, why }] : []
        })
        .sort((a, b) => (b.move.unit ?? 0) - (a.move.unit ?? 0) || b.move.at - a.move.at)
        .map(({ move, why }) => {
            const row: Proposal = { ...NONE, key: `revert:${move.id}`, kind: "revert", source: "revert", clockId: clock.id, arcId: clock.arcId, moveId: move.id, delta: 0, at: now, from: 0, to: 0, completes: false, why, effects: move.entryId ? ["A entrada do diário deste movimento continua lá. Confira se ela ainda vale."] : [] }
            const { from, to } = outcomeOf(clock, decided, [row])
            return { ...row, delta: to - from, from, to }
        })
}

function clockProposals(clock: Clock, input: StoryInput, now: number, taken: ReadonlySet<string>): Proposal[] {
    const candidates = candidatesOf(clock, input, now, taken)
    const decided = decidedEvents(clock, input.moves)
    const { steps } = runClock(clock, [...decided, ...candidates])
    return candidates.flatMap((candidate): Proposal[] => {
        // Fora do limite, ele não muda nada: não há o que decidir.
        if (!steps.has(candidate.key)) return []
        const { rank: _rank, order: _order, decided: _decided, ...rest } = candidate
        const row: Proposal = { ...NONE, ...rest, clockId: clock.id, arcId: clock.arcId, from: 0, to: 0, completes: false }
        const outcome = outcomeOf(clock, decided, [row])
        return [{ ...row, ...outcome, effects: outcome.completes ? completionEffects(clock, input.clocks) : [] }]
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
