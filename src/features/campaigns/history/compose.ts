import { resolveTarget, type WikiRecord } from "../analysis/matching"
import { nameKey } from "../journal/aliases"
import type { PlanContent } from "../plan/types"
import type { PlayWhen } from "../play/when"
import { orderSessions, placeSessions, readDate, type ReadDate } from "./chronology"
import { HISTORY_ENTITIES, HISTORY_LIMITS as L, type HistoryAlert, type HistoryCertainty, type HistoryEntity } from "./constants"
import { settleIdentities, type Named } from "./identity"
import type { EventsOutput, IdentitiesOutput, OutlineOutput, RelateOutput } from "./schema"
import { EMPTY_CONTENT, historySourceKey, type HistoryDraft, type HistorySource } from "./types"

/**
 * Do que a IA leu à proposta (DND-145). O servidor decide o que é certo: a sessão de um fato que já tem partida, a data, quem é quem e
 * o que não tem fonte. Módulo puro.
 */
export interface HistoryFact {
    code: string
    kind: string
    name: string
    text: string
    label: string
    when: string
    /** `null`: a citação não foi encontrada na fonte. */
    source: HistorySource | null
    play: string | null
    entry: string | null
    /** Nota de onde o fato saiu, tenha a citação sido encontrada ou não. */
    note: string | null
}
export interface Play {
    _id: string
    title: string
    startedAt: number
    when?: PlayWhen
    sessionId: string | null
}
export interface SessionRow {
    key: string
    code: string
    play: Play | null
    title: string
    summary: string
    facts: HistoryFact[]
    /** Notas de onde o título, o resumo e a data saíram. */
    notes: string[]
    /** Partida que já existia: fatos que só chegaram a ela por causa de notas, e quais. */
    lent: Map<HistoryFact, string[]>
    date: ReadDate | null
    order: number
}
/** Código dos fatos que nenhuma sessão recebeu. */
export const LOOSE = "J0"

const pick = (codes: readonly string[], byCode: ReadonlyMap<string, HistoryFact>) => [...new Set(codes.map((code) => code.trim().toUpperCase()))].flatMap((code) => byCode.get(code) ?? [])
function sourcesOf(facts: readonly HistoryFact[]): HistorySource[] {
    return [...new Map(facts.flatMap((fact) => (fact.source ? [[historySourceKey(fact.source), fact.source] as const] : []))).values()].slice(0, L.sources)
}
const notesOf = (facts: readonly HistoryFact[]) => [...new Set(facts.flatMap((fact) => fact.note ?? []))]
/** Identidade de um item: os trechos que ele cita; sem nenhum, o título. */
const fingerprintOf = (sources: readonly HistorySource[], title: string) => (sources.length ? sources.map(historySourceKey).sort().join("|") : `titulo:${nameKey(title)}`)
const dayKey = (at: number) => new Date(at - 3 * 3600_000).toISOString().slice(0, 10)

export function composeSessions(outline: OutlineOutput, facts: readonly HistoryFact[], plays: readonly Play[], now: number): { rows: SessionRow[]; loose: HistoryFact[] } {
    const byCode = new Map(facts.map((fact) => [fact.code, fact]))
    const known = plays.map((play, i): SessionRow => ({ key: `play:${play._id}`, code: `J${i + 1}`, play, title: play.title, summary: "", facts: facts.filter((fact) => fact.play === play._id), notes: [], lent: new Map(), date: null, order: 0 }))
    const placed = new Set(known.flatMap((row) => row.facts))
    const rows: SessionRow[] = []
    let count = plays.length
    for (const session of outline.sessions) {
        const cited = pick(session.facts, byCode)
        const fact = session.date ? byCode.get(session.date) : undefined
        const date = fact?.when ? readDate(fact.when, now) : null
        const sameDay = date?.when.precision === "day" ? plays.filter((play) => (!play.when || play.when.precision === "day") && dayKey(play.startedAt) === dayKey(date.at!)) : []
        const told = new Set(cited.flatMap((row) => row.play ?? []))
        const played = known.find((row) => row.code === session.is) ?? (sameDay.length === 1 ? known.find((row) => row.play === sameDay[0]) : told.size === 1 ? known.find((row) => told.has(row.play!._id)) : undefined)
        // O que uma partida conta é daquela partida, diga a IA o que disser.
        const own = cited.filter((row) => !placed.has(row))
        for (const row of own) placed.add(row)
        if (played) {
            played.facts.push(...own)
            // Sem outra fonte que aponte a partida, quem levou estes fatos até ela pode ter sido a nota, inclusive a que só disse a data.
            const sure = cited.some((row) => row.play === played.play!._id && !row.note) || (fact && !fact.note && sameDay.length === 1 && sameDay[0] === played.play)
            const notes = sure ? [] : notesOf(fact?.when ? [...cited, fact] : cited)
            if (notes.length) for (const row of own) played.lent.set(row, notes)
            if (!rows.includes(played)) rows.push(played)
        } else if (own.length) {
            count++
            rows.push({ key: `session:${count}`, code: `J${count}`, play: null, title: session.title || `Sessão ${rows.length + 1}`, summary: session.summary, facts: own, notes: notesOf(fact?.when ? [...cited, fact] : cited), lent: new Map(), date, order: 0 })
        }
    }
    const all = [...rows, ...known.filter((row) => !rows.includes(row))].map((row) => ({ row, at: row.play?.startedAt ?? row.date?.at ?? null, fixed: row.play !== null || row.date?.when.precision === "day" }))
    const ordered = orderSessions(all).map(({ row }, order) => ({ ...row, order }))
    return { rows: ordered, loose: facts.filter((fact) => !placed.has(fact) && !HISTORY_ENTITIES.includes(fact.kind as HistoryEntity)) }
}

/** Nomes próprios das fontes, na grafia em que aparecem primeiro. */
export function namesOf(facts: readonly HistoryFact[], events: EventsOutput["events"], max = 150): { key: string; name: string; kind: HistoryEntity | null; facts: HistoryFact[] }[] {
    const out = new Map<string, { key: string; name: string; kind: HistoryEntity | null; facts: HistoryFact[] }>()
    const byCode = new Map(facts.map((fact) => [fact.code, fact]))
    const add = (name: string, kind: HistoryEntity | null, own: readonly HistoryFact[]) => {
        const key = nameKey(name)
        if (key.length < 2) return
        const row = out.get(key) ?? { key, name, kind: null, facts: [] }
        out.set(key, { ...row, kind: row.kind ?? kind, facts: [...new Set([...row.facts, ...own])] })
    }
    for (const fact of facts) if (fact.name && HISTORY_ENTITIES.includes(fact.kind as HistoryEntity)) add(fact.name, fact.kind as HistoryEntity, [fact])
    for (const event of events) for (const name of event.involved) add(name, null, pick(event.facts, byCode))
    return [...out.values()].slice(0, max)
}

export interface ComposeInput {
    facts: readonly HistoryFact[]
    outline: OutlineOutput
    sessions: readonly SessionRow[]
    events: EventsOutput["events"]
    /** Acontecimentos do diário, na ordem dos códigos `Y1…`. */
    eventRecords: readonly WikiRecord[]
    /** Todos os acontecimentos do diário: um título igual vale mesmo sem ter ido para a IA. */
    happened: readonly WikiRecord[]
    names: ReturnType<typeof namesOf>
    identities: IdentitiesOutput["names"]
    /** Registros da campanha, na ordem dos códigos `R1…`. */
    records: readonly WikiRecord[]
    /** Todos os registros que não são acontecimentos: um nome igual vale mesmo sem ter ido para a IA. */
    people: readonly WikiRecord[]
    relate: RelateOutput | null
    bookFacts: readonly HistoryFact[]
    plan: Pick<PlanContent, "nodes">
    nodeCodes: ReadonlyMap<string, string>
    now: number
}

const numbered = <T>(list: readonly T[], prefix: string, code: string | null): T | undefined => (code && new RegExp(`^${prefix}\\d+$`).test(code) ? list[Number(code.slice(prefix.length)) - 1] : undefined)

export function composeHistory(input: ComposeInput): HistoryDraft[] {
    const { facts, sessions, now } = input
    const byCode = new Map(facts.map((fact) => [fact.code, fact]))
    const bookByCode = new Map(input.bookFacts.map((fact) => [fact.code, fact]))
    const nodes = new Map(input.plan.nodes.map((node) => [node.id, node]))
    const linkOf = (code: string) => {
        const row = input.relate?.links.find((link) => link.item.trim().toUpperCase() === code)
        const node = input.nodeCodes.get(row?.node ?? "") ?? null
        const sources = row ? sourcesOf(pick(row.facts, bookByCode)) : []
        // Sem o item do plano nem um trecho do livro, a diferença não tem com o que ser comparada.
        return { node, book: row?.reason && (node || sources.length) ? { reason: row.reason, sources } : null }
    }

    // Um texto sem nenhum fato citado pode ter saído de qualquer uma das notas lidas.
    const notesFrom = (...groups: readonly (readonly HistoryFact[])[]) => notesOf(groups.every((group) => group.length) ? groups.flat() : facts)

    const places = placeSessions(sessions.map((row) => ({ at: row.play?.startedAt ?? row.date?.at ?? null, fixed: row.play !== null || row.date?.when.precision === "day", slack: row.date?.slack ?? 0 })), now)
    const bySession = new Map(sessions.map((row) => [row.code, row]))
    const out: HistoryDraft[] = sessions.map((row, i): HistoryDraft => {
        const { node, book } = linkOf(row.code)
        const base = { key: row.key, kind: "session" as const, target: null, options: [] }
        if (row.play) return { ...base, fingerprint: row.key, certainty: "confirmed", known: true, sources: [], alerts: [], machine: { ...EMPTY_CONTENT, title: row.title, order: row.order, when: row.play.when ?? null, at: row.play.startedAt, play: row.play._id, node: row.play.sessionId ?? node, book } }
        const sources = sourcesOf(row.facts)
        const when = row.date?.when ?? { precision: "unknown" as const, text: "" }
        const certainty: HistoryCertainty = !sources.length ? "unknown" : when.precision === "day" ? "confirmed" : "inferred"
        const kind = nodes.get(node ?? "")?.kind
        return {
            ...base,
            fingerprint: fingerprintOf(sources, row.title),
            certainty,
            sources,
            alerts: places[i]!.off ? ["date"] : [],
            machine: { ...EMPTY_CONTENT, title: row.title, text: row.summary, reason: certainty === "inferred" ? "A sessão foi montada a partir das fontes, mas elas não dizem o dia exato." : "", order: row.order, when, at: row.date?.at ?? null, node: kind === "session" ? node : null, book, notes: row.notes },
        }
    })

    const people = input.people
    const claims = new Map(input.identities.flatMap((row) => {
        const name = numbered(input.names, "N", row.code.trim().toUpperCase())
        return name ? [[name.key, row] as const] : []
    }))
    const named = input.names.map((row): Named => {
        const claim = claims.get(row.key)
        return { key: row.key, name: row.name, record: numbered(input.records, "R", claim?.is ?? null)?.id ?? null, same: numbered(input.names, "N", claim?.same ?? null)?.key ?? null }
    })
    const settled = settleIdentities(named, people)
    const recordOf = new Map(people.map((record) => [record.id, record]))
    const names = new Set(input.names.map((row) => row.key))
    input.names.forEach((row, order) => {
        const claim = claims.get(row.key)
        const { target, options } = settled.get(row.key)!
        const cited = claim ? pick(claim.facts, byCode) : []
        const sources = sourcesOf(cited.length ? cited : row.facts)
        // O nome é da nota quando só ela o cita, ainda que o texto venha de outra fonte.
        const notes = notesFrom(cited.length ? [...cited, ...(row.facts.every((fact) => fact.note) ? row.facts : [])] : row.facts)
        const record = target ? recordOf.get(target) : undefined
        const text = claim?.text ?? ""
        const recorded = record?.kind as HistoryEntity | undefined
        out.push({
            key: row.key,
            kind: "entity",
            fingerprint: `nome:${row.key}`,
            certainty: !sources.length ? "unknown" : target === null ? "inferred" : "confirmed",
            known: Boolean(record && !text),
            target,
            options,
            sources,
            alerts: [],
            machine: { ...EMPTY_CONTENT, title: row.name, text, reason: target === null ? (claim?.reason || "O nome é parecido com outro que já existe.") : "", order, entity: (recorded && HISTORY_ENTITIES.includes(recorded) ? recorded : null) ?? claim?.kind ?? row.kind ?? "npc", notes },
        })
    })

    const titled = input.happened.map(({ id, title }) => ({ id, names: [title] }))
    const homeOf = new Map(sessions.flatMap((row) => row.facts.map((fact) => [fact.code, row] as const)))
    const events = input.events.flatMap((event, i): HistoryDraft[] => {
        const cited = pick(event.facts, byCode)
        // A sessão é a dos trechos citados, diga a IA o que disser. Com trechos de sessões diferentes, quem escolhe é o mestre.
        const claimed = bySession.get(event.session.trim().toUpperCase())
        const homes = [...new Set(cited.flatMap((fact) => homeOf.get(fact.code) ?? []))]
        const session = homes.length > 1 ? undefined : (homes[0] ?? claimed)
        const clash = homes.length > 1 || (homes.length === 1 && claimed !== undefined && claimed !== homes[0])
        // A ligação com a partida só depende das notas quando nenhum dos trechos chegou a ela de outro jeito.
        const led = (homes.length ? cited.filter((fact) => homeOf.has(fact.code)) : (session?.facts ?? [])).map((fact) => session?.lent.get(fact) ?? [])
        const sessionNotes = led.every((notes) => notes.length) ? [...new Set(led.flat())] : []
        const sources = sourcesOf(cited)
        const told = [...new Set(cited.flatMap((fact) => fact.entry ?? []))].map((id) => `entry:${id}`)
        const found = told.length ? { target: told.length === 1 ? told[0]! : null, options: told.length === 1 ? [] : told } : resolveTarget({ name: event.title, aliases: [], claimed: numbered(input.eventRecords, "Y", event.is)?.id ?? null }, titled)
        const registered = found.target !== null && found.target !== "new"
        // O diário já conta isto, e nada mais foi dito em outro lugar.
        const known = registered && (!event.text || cited.every((fact) => fact.entry !== null))
        const dated = session?.play || session?.date?.when.precision === "day"
        const { node, book } = linkOf(`V${i + 1}`)
        const linked = node ? nodes.get(node)?.entryId : null
        const alerts: HistoryAlert[] = [...(linked && `entry:${linked}` !== found.target ? ["linked" as const] : []), ...(clash ? ["session" as const] : [])]
        return [
            {
                key: `event:${i}`,
                kind: "event",
                fingerprint: fingerprintOf(sources, event.title),
                certainty: !sources.length ? "unknown" : event.deduced || !dated || clash || !homes.length || found.target === null ? "inferred" : "confirmed",
                known,
                target: found.target,
                options: found.options,
                sources,
                alerts,
                machine: {
                    ...EMPTY_CONTENT,
                    title: event.title,
                    text: event.text,
                    reason: found.target === null ? "O diário já tem um acontecimento parecido. Diga se é o mesmo." : !sources.length ? "Nenhuma das fontes escolhidas diz isto." : event.deduced ? "Parte disto foi deduzida." : homes.length > 1 ? "Os trechos citados são de sessões diferentes. Diga em qual isto aconteceu." : clash ? "Os trechos citados não são da sessão que a IA indicou." : !session ? "As fontes não dizem em que sessão foi." : !homes.length ? "A sessão foi deduzida." : !dated ? "A data da sessão não é certa." : "",
                    order: i,
                    session: session?.key ?? null,
                    involved: [...new Set(event.involved.map(nameKey))].filter((key) => names.has(key)),
                    node,
                    book,
                    notes: notesFrom(cited),
                    sessionNotes,
                },
            },
        ]
    })
    out.push(...unique(events))

    const itemOf = (cited: readonly HistoryFact[]) => {
        const keys = new Set(sourcesOf(cited).map(historySourceKey))
        const scored = events.map((event) => ({ key: event.key, count: event.sources.filter((source) => keys.has(historySourceKey(source))).length })).sort((a, b) => b.count - a.count)
        return scored[0]?.count ? scored[0].key : null
    }
    const contradictions = input.outline.contradictions.flatMap((row, order): HistoryDraft[] => {
        const [a, b] = [pick(row.a.facts, byCode), pick(row.b.facts, byCode)]
        const [left, right] = [sourcesOf(a), sourcesOf(b)]
        if (!left.length || !right.length) return []
        const [one, two] = [itemOf(a), itemOf(b)]
        const same = one !== null && one === two
        return [
            {
                key: `contradiction:${order}`,
                kind: "contradiction",
                fingerprint: fingerprintOf([...left, ...right], row.topic),
                certainty: "inferred",
                target: null,
                options: [],
                sources: [...left, ...right].slice(0, L.sources),
                alerts: [],
                machine: { ...EMPTY_CONTENT, title: row.topic, reason: row.reason, order, sides: [{ item: one, text: row.a.text, sources: left, notes: notesOf(a) }, { item: same ? null : two, text: row.b.text, sources: right, notes: notesOf(b) }] },
            },
        ]
    })
    out.push(...unique(contradictions))

    const { point } = input.outline
    const current = input.nodeCodes.get(input.relate?.current ?? "") ?? null
    // Sem resposta da IA o item nasce vazio: é nele que o mestre escreve onde o grupo está.
    if (point || current || out.length) {
        const loose = point?.loose ?? []
        const told = point ? [...(point.title || point.text ? [point.facts] : []), ...loose.map((row) => row.facts)].map((codes) => pick(codes, byCode)) : []
        const sources = sourcesOf(told.flat())
        out.push({
            key: "point",
            kind: "point",
            fingerprint: "point",
            certainty: sources.length ? "inferred" : "unknown",
            target: null,
            options: [],
            sources,
            alerts: [],
            machine: { ...EMPTY_CONTENT, title: point?.title || "Onde o grupo está", text: point?.text ?? "", reason: point || current ? "Deduzido das fontes mais recentes. Confirme antes de seguir." : "As fontes não dizem onde o grupo está. Escreva antes de confirmar.", node: current, loose: loose.map((row) => row.text), notes: notesFrom(...told) },
        })
    }
    return out
}

/** Dois itens com os mesmos trechos são o mesmo: o primeiro fica, e o segundo ganha o título na identidade. */
function unique(drafts: readonly HistoryDraft[]): HistoryDraft[] {
    const seen = new Set<string>()
    return drafts.flatMap((draft) => {
        const fingerprint = seen.has(draft.fingerprint) ? `${draft.fingerprint}#${nameKey(draft.machine.title)}` : draft.fingerprint
        if (seen.has(fingerprint)) return []
        seen.add(fingerprint)
        return [{ ...draft, fingerprint }]
    })
}
