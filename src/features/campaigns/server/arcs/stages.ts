import { hitAnswerSchema, ideasAnswerSchema, timeAnswerSchema, type TimeUnit } from "../../arcs/answers"
import type { StoryCalendar } from "../../arcs/calendar"
import { ARC_KIND_LABELS, ARC_LIMITS as L, HOURS_IN_DAY } from "../../arcs/constants"
import type { FactTrigger } from "../../arcs/types"
import { sourceSession } from "../../journal/sources"
import { arcReadings, type ArcReadingDoc } from "../../models/arcs"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { playNotes, plays, type PlayDoc } from "../../models/plays"
import { asks, progress, type ArcJob } from "./job"
import { hitInstructions, hitPrompt, ideasInstructions, ideasPrompt, timeInstructions, timePrompt } from "./prompts"
import { newIdeas } from "./queue"
import { factStamp, plain, stampOf, triggerStamp, type Story } from "./source"

/** Etapas da leitura (DND-141): quanto tempo passou, que fatos movem relógios e como o grupo pode participar. Nada é gravado aqui. */
type Fresh<K extends ArcReadingDoc["kind"]> = Extract<ArcReadingDoc, { kind: K }>
type Fact = { id: string; title: string; text: string; sessions: Set<string> }

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const same = (text: string) => plain(text).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[“”„"'’‘*_]/g, "").replace(/\s+/g, " ").toLowerCase().trim()
/** O trecho está mesmo no texto? Reticências e aspas da IA não contam. */
export function quoted(quote: string, text: string) {
    const parts = same(quote).split(/…|\.{3}/).map((part) => part.trim()).filter(Boolean)
    const body = same(text)
    return parts.length > 0 && parts.join(" ").length >= 6 && parts.every((part) => body.includes(part))
}

export async function loadFacts(campaignId: string): Promise<Fact[]> {
    const rows = await JournalEntries.find({ campaignId, deletedAt: null, happened: true }).select({ "draft.title": 1, "draft.body": 1, "draft.sources": 1 }).sort({ createdAt: 1, _id: 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>()
    return rows.map(({ _id, draft }) => ({ id: String(_id), title: draft.title, text: plain(draft.body), sessions: new Set((draft.sources ?? []).map(sourceSession)) }))
}

/** O que se sabe de cada partida: o resumo do mestre, os fatos do Escudo que ele não tirou e as entradas confirmadas dela. */
async function tellings(campaignId: string, facts: readonly Fact[]) {
    const [list, notes] = await Promise.all([
        plays().find({ campaignId, status: "closed" }).sort({ startedAt: -1, _id: 1 }).toArray(),
        playNotes().find({ campaignId, kind: "fact", removedAt: null }).sort({ at: 1, _id: 1 }).toArray(),
    ])
    return list.map((play: PlayDoc) => {
        const own = facts.filter((fact) => [play._id, play.analysisId, ...play.recordings].some((id) => id && fact.sessions.has(id)))
        const without = new Set(play.closing?.without)
        const marked = notes.flatMap((note) => (note.playId === play._id && !without.has(note._id) ? [note.text] : []))
        const text = cut([plain(play.closing?.summary ?? ""), ...marked, ...own.map((fact) => `${fact.title}. ${fact.text}`)].filter(Boolean).join("\n\n"), 24_000)
        return { play, own, text, stamp: stampOf(text) }
    })
}

/** Um mês e um ano duram o que duram neste calendário; sem ele, 30 e 365 dias. */
export function hoursIn(unit: TimeUnit, calendar: StoryCalendar | null): number {
    if (unit === "hour") return 1
    const months = calendar?.periods.filter((period) => !period.loose) ?? []
    const days = {
        day: 1,
        week: calendar?.weekdays.length || 7,
        month: months.length ? Math.round(months.reduce((sum, period) => sum + period.days, 0) / months.length) : 30,
        year: calendar?.periods.reduce((sum, period) => sum + period.days, 0) ?? 365,
    }[unit]
    return days * HOURS_IN_DAY
}

/** Um lote por vez, até cobrir todas as partidas: cada um é gravado antes do seguinte. */
export async function* readTimes(job: ArcJob, story: Story, facts: readonly Fact[]): AsyncGenerator<Fresh<"time">[]> {
    const campaignId = story.campaignId
    const known = new Map((await arcReadings().find({ campaignId, kind: "time" }).toArray()).flatMap((row) => (row.kind === "time" ? [[row.playId, row] as const] : [])))
    const timed = new Set(story.spans.flatMap((span) => (span.playId && span.hours !== null ? [span.playId] : [])))
    const rows = (await tellings(campaignId, facts))
        // O tempo que o mestre já disse dispensa a leitura; se ele veio de uma, um texto novo é lido de novo.
        .filter(({ play, text, stamp }) => text && known.get(play._id)?.stamp !== stamp && (!timed.has(play._id) || known.has(play._id)))
    const batches = Array.from({ length: Math.ceil(rows.length / L.readPlays) }, (_, i) => rows.slice(i * L.readPlays, (i + 1) * L.readPlays).map((row, j) => ({ ...row, code: `S${j + 1}` })))
    for (const [index, batch] of batches.entries()) {
        await progress(job, "time", index, batches.length)
        yield await readTimeBatch(job, story, batch)
    }
}

type Telling = Awaited<ReturnType<typeof tellings>>[number]
async function readTimeBatch(job: ArcJob, story: Story, rows: readonly (Telling & { code: string })[]): Promise<Fresh<"time">[]> {
    const { campaignId } = story
    const { sessions } = await asks(job)("time", timeAnswerSchema, { instructions: timeInstructions(job.settings.structurer.instructions), prompt: timePrompt(rows.map(({ code, play, text }) => ({ code, title: play.title, text }))) })
    return rows.map(({ code, play, text, own, stamp }): Fresh<"time"> => {
        const said = sessions.find((row) => row.session.trim().toUpperCase() === code)
        const parts = (said?.parts ?? []).filter((part) => quoted(part.quote, text))
        const base = { _id: `${campaignId}:time:${play._id}`, campaignId, createdAt: Date.now(), kind: "time" as const, playId: play._id, stamp }
        if (!said || !parts.length) return { ...base, none: true, hours: null, certainty: "unknown", factId: null, quote: "", why: "", confidence: "unsure" }
        const open = parts.some((part) => part.count === null)
        const hours = Math.round(parts.reduce((sum, part) => sum + (part.count ?? 0) * hoursIn(part.unit, story.time.calendar), 0))
        const usable = !open && hours > 0 && hours <= L.hours
        return {
            ...base,
            none: false,
            hours: usable ? hours : null,
            certainty: !usable ? "unknown" : parts.some((part) => part.approximate) ? "approximate" : "exact",
            factId: own.find((fact) => quoted(parts[0]!.quote, `${fact.title}. ${fact.text}`))?.id ?? null,
            quote: cut(parts.map((part) => part.quote).join(" … "), L.quote),
            why: said.why,
            // Um trecho que não existe no texto põe a soma toda em dúvida.
            confidence: parts.length < said.parts.length ? "unsure" : said.confidence,
        }
    })
}

/** `open`: sobrou um par em que a IA viu um acerto sem um trecho que o comprove. Ele não conta como lido, nem a favor nem contra. */
export async function readTriggers(job: ArcJob, story: Story, facts: readonly Fact[]): Promise<{ hits: Fresh<"trigger">[]; seen: Fresh<"seen">[]; rewritten: string[]; open: boolean }> {
    const campaignId = story.campaignId
    const triggers = story.clocks.flatMap((clock) => clock.triggers.flatMap((trigger) => (trigger.kind === "fact" ? [{ clock, trigger: trigger as FactTrigger, stamp: triggerStamp(trigger) }] : [])))
    if (!triggers.length) return { hits: [], seen: [], rewritten: [], open: false }
    const known = new Map((await arcReadings().find({ campaignId, kind: "seen" }).toArray()).flatMap((row) => (row.kind === "seen" ? [[row.factId, row] as const] : [])))
    const old = triggers.map(({ trigger }) => new Set(trigger.known))
    const pending = facts.flatMap((fact) => {
        const stamp = factStamp(fact.title, fact.text)
        const row = known.get(fact.id)
        const read = new Set(row?.stamp === stamp ? row.triggers : [])
        const missing = triggers.filter((item, i) => !read.has(item.stamp) && !old[i]!.has(fact.id))
        const again = row?.stamp === stamp && missing.some((item) => row.open?.includes(item.stamp))
        return missing.length ? [{ fact, stamp, missing, read, again }] : []
    })
    const batches = Array.from({ length: Math.ceil(pending.length / L.readFacts) }, (_, i) => pending.slice(i * L.readFacts, (i + 1) * L.readFacts))
    const hits: Fresh<"trigger">[] = []
    const seen: Fresh<"seen">[] = []
    for (const [index, batch] of batches.entries()) {
        await progress(job, "triggers", index, batches.length)
        const asked = triggers.filter((item) => batch.some((row) => row.missing.includes(item))).map((item, i) => ({ ...item, code: `G${i + 1}` }))
        const rows = batch.map((row, i) => ({ ...row, code: `F${i + 1}` }))
        // Reler um par em aberto é um pedido novo: a resposta guardada traria o mesmo trecho errado.
        const answer = await asks(job, batch.some((row) => row.again) ? `again:${job.doc.round}` : undefined)("triggers", hitAnswerSchema, {
            instructions: hitInstructions(job.settings.structurer.instructions),
            prompt: hitPrompt(asked.map(({ code, clock, trigger }) => ({ code, clock: clock.title, text: trigger.text })), rows.map(({ code, fact }) => ({ code, title: fact.title, text: cut(fact.text, 2000) }))),
        })
        const doubts: { factId: string; trigger: string }[] = []
        for (const hit of answer.hits) {
            const row = rows.find(({ code }) => code === hit.fact.trim().toUpperCase())
            const to = asked.find(({ code }) => code === hit.trigger.trim().toUpperCase())
            if (!row || !to || !row.missing.some((item) => item.trigger.id === to.trigger.id)) continue
            if (!quoted(hit.quote, `${row.fact.title}. ${row.fact.text}`)) {
                doubts.push({ factId: row.fact.id, trigger: to.stamp })
                continue
            }
            hits.push({ _id: `${campaignId}:trigger:${to.trigger.id}:${row.fact.id}`, campaignId, createdAt: Date.now(), kind: "trigger", clockId: to.clock.id, triggerId: to.trigger.id, factId: row.fact.id, stamp: row.stamp, trigger: to.stamp, quote: hit.quote, why: hit.why, confidence: hit.confidence })
        }
        seen.push(
            ...rows.map(({ fact, stamp, read }) => {
                const open = [...new Set(doubts.flatMap((doubt) => (doubt.factId === fact.id && !hits.some((hit) => hit.factId === fact.id && hit.trigger === doubt.trigger) ? [doubt.trigger] : [])))]
                const done = triggers.flatMap((item) => (open.includes(item.stamp) ? [] : [item.stamp]))
                return { _id: `${campaignId}:seen:${fact.id}`, campaignId, createdAt: Date.now(), kind: "seen" as const, factId: fact.id, stamp, triggers: [...new Set([...read, ...done])], open }
            }),
        )
    }
    return { hits: [...new Map(hits.map((hit) => [hit._id, hit])).values()], seen, rewritten: seen.flatMap((row) => (known.has(row.factId) && known.get(row.factId)!.stamp !== row.stamp ? [row.factId] : [])), open: seen.some((row) => row.open?.length) }
}

export async function readIdeas(job: ArcJob, story: Story, facts: readonly Fact[], { arcId, asked }: { arcId: string; asked: string }): Promise<Fresh<"ideas"> | null> {
    const { campaignId } = story
    const arc = story.plan.content.arcs.find((row) => row.id === arcId)
    if (!arc) return null
    await progress(job, "ideas", 0, 1)
    const characters = await JournalEntries.find({ campaignId, deletedAt: null, kind: "character" }).select({ "draft.title": 1, "draft.body": 1 }).sort({ _id: 1 }).limit(20).lean<Pick<JournalEntryDoc, "draft">[]>()
    const named = new Map((await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: [arc.ownerEntryId, ...(arc.involved ?? [])].filter((id): id is string => Boolean(id)) } }).select({ "draft.title": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>()).map((row) => [String(row._id), row.draft.title]))
    const part = (label: string, text: string | undefined) => (text ? `${label}: ${plain(text)}` : "")
    const about = [
        `${arc.title} (${ARC_KIND_LABELS[arc.kind ?? "main"]})`,
        part("Resumo", arc.summary),
        part("De quem é", named.get(arc.ownerEntryId ?? "")),
        part("Quem participa", (arc.involved ?? []).flatMap((id) => named.get(id) ?? []).join(", ")),
        part("Motivação", arc.motivation),
        part("Se ninguém intervier", arc.stakes),
        part("Antecedentes", arc.background),
        part("Ideias que o mestre já tem", arc.opportunities?.map((row) => row.text).join(" / ")),
    ]
    const { ideas } = await asks(job, asked)("ideas", ideasAnswerSchema, {
        instructions: ideasInstructions(job.settings.structurer.instructions),
        prompt: ideasPrompt(about.filter(Boolean).join("\n"), characters.map(({ draft }) => ({ title: draft.title, text: cut(plain(draft.body), 3000) })), facts.slice(-20).map((fact) => cut(`${fact.title}. ${fact.text}`, 400))),
    })
    return { _id: `${campaignId}:ideas:${arcId}`, campaignId, createdAt: Date.now(), kind: "ideas", arcId, items: newIdeas(ideas) }
}
