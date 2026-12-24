import { historySourceKey, type HistoryDraft } from "../../history/types"
import { composeHistory, composeSessions, LOOSE, namesOf, type HistoryFact } from "../../history/compose"
import { HISTORY_LIMITS as L } from "../../history/constants"
import { eventsOutput, identitiesOutput, outlineOutput, readOutput, relateOutput, type EventsOutput } from "../../history/schema"
import { relevantRecords, type WikiRecord } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import { PLAN_KIND_LABELS, type PlanKind } from "../../plan/constants"
import { planTree } from "../../plan/tree"
import { playDate } from "../../play/when"
import type { HistoryDoc } from "../../models/history"
import { loadRecords } from "../analysis/records"
import { planDocOf } from "../chapters/round"
import { contentOf } from "../plan/plan"
import { StageError } from "../structure/job"
import { line } from "../structure/prompts"
import { fitFacts, lanes } from "../structure/reading"
import { ownText, rereadItems } from "./imported"
import { loadItems } from "./items"
import { progress, runStage, type HistoryJob } from "./job"
import { eventsInstructions, eventsPrompt, identitiesInstructions, identitiesPrompt, outlineInstructions, outlinePrompt, readInstructions, readPrompt, relateInstructions, relatePrompt } from "./prompts"
import { loadPlays, loadReading, type HistoryBlock } from "./sources"

/** Uma rodada da reconstrução (DND-145): ler as fontes, montar as sessões, reconhecer nomes e comparar com o plano. Nada é gravado aqui. */
export interface Round {
    drafts: HistoryDraft[]
    /** Tipos que a rodada refez; os outros ficam como estão. */
    kinds: ReadonlySet<HistoryDraft["kind"]>
    facts: Partial<Pick<HistoryDoc, "gaps" | "missing" | "trimmed">>
}
const REBUILT = new Set(["session", "event", "entity", "contradiction", "point"] as const)
/** Texto de fatos num pedido de acontecimentos. */
const GROUP = 40_000

async function readFacts(job: HistoryJob, blocks: readonly HistoryBlock[]): Promise<HistoryFact[][]> {
    const instructions = readInstructions(job.settings.structurer.instructions)
    let done = 0
    await progress(job, "read", 0, blocks.length)
    return lanes(blocks, job.settings.concurrency, async (block) => {
        const { facts } = await runStage(job, "read", readOutput, { instructions, prompt: readPrompt(block) })
        await progress(job, "read", ++done, blocks.length)
        const byCode = new Map(block.passages.map((passage) => [passage.code, passage]))
        return facts.flatMap(({ passage: code, quote, when, ...fact }): HistoryFact[] => {
            const passage = byCode.get(code.trim().toUpperCase())
            if (!passage) return []
            const source = passage.cite(quote)
            // Do livro só interessa o que está mesmo nele; das outras fontes, o que não foi achado aparece como desconhecido.
            if (!source && block.role === "book") return []
            // Uma data só vale se estiver escrita no trecho.
            const dated = when && nameKey(passage.text).includes(nameKey(when)) ? when : ""
            return [{ ...fact, code: "", label: `${block.title}, ${passage.label}`, when: passage.date || dated, source, play: passage.play, entry: passage.entry, note: passage.note }]
        })
    })
}
const coded = (facts: readonly HistoryFact[], prefix: string) => facts.map((fact, i) => ({ ...fact, code: `${prefix}${i + 1}` }))
const size = (facts: readonly HistoryFact[]) => facts.reduce((sum, fact) => sum + fact.text.length + fact.name.length + fact.label.length + 20, 0)

export async function rebuild(job: HistoryJob): Promise<Round> {
    const { doc, settings } = job
    const campaignId = doc._id
    const own = settings.structurer.instructions
    const now = doc.startedAt
    const plays = await loadPlays(campaignId)
    const { blocks, gaps, missing } = await loadReading(campaignId, doc.ownerId, doc.config, plays)
    if (!blocks.some((block) => block.role === "history")) throw new StageError("empty", true)

    const groups = await readFacts(job, blocks)
    const of = (role: HistoryBlock["role"]) => groups.filter((_, i) => blocks[i]!.role === role)
    const told = fitFacts(of("history"), L.facts)
    const written = fitFacts(of("book"), L.book)
    const stored = await loadItems(campaignId)
    // Trecho que já virou uma partida é dela, mesmo que a IA não a reconheça.
    const imported = new Map(stored.flatMap((item) => (item.kind === "session" && item.applied?.play ? item.sources.map((source) => [historySourceKey(source), item.applied!.play!.id] as const) : [])))
    const facts = coded(of("history").flat().filter((fact) => told.kept.has(fact)), "E").map((fact) => ({ ...fact, play: fact.play ?? (fact.source && imported.get(historySourceKey(fact.source))) ?? null }))
    const bookFacts = coded(of("book").flat().filter((fact) => written.kept.has(fact)), "B")
    if (!facts.length) throw new StageError("empty", true)

    await progress(job, "sessions", 0, 2)
    const known = plays.map((play, i) => `J${i + 1} | ${playDate(play.startedAt, play.when, (at) => new Date(at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }))} | ${line(play.title)}`).join("\n")
    const outline = await runStage(job, "sessions", outlineOutput, { instructions: outlineInstructions(own), prompt: outlinePrompt(facts, known) })
    const { rows, loose } = composeSessions(outline, facts, plays, now)

    const records = await loadRecords(campaignId, null)
    const [happened, people] = [records.filter((record) => record.kind === "event"), records.filter((record) => record.kind !== "event")]
    const text = facts.map((fact) => `${fact.name} ${fact.text}`).join("\n")
    const cited = new Set(facts.flatMap((fact) => fact.entry ?? []))
    const eventRecords = [...happened.filter((record) => cited.has(record.entry?.id ?? "")), ...relevantRecords(happened, [], text, L.records).filter((record) => !cited.has(record.entry?.id ?? ""))].slice(0, L.records)
    const before = ownText(rereadItems(stored, doc.config))
    const bodyOf = (record: WikiRecord) => line(record.entry ? before.of(record.entry.id, record.entry.body) : "").slice(0, 300)
    const events = await readEvents(job, [...rows.filter((row) => row.facts.length), ...(loose.length ? [{ code: LOOSE, title: "Sem sessão definida", facts: loose }] : [])], eventRecords, bodyOf)

    const names = namesOf(facts, events)
    await progress(job, "identities", 0, 1)
    const candidates = relevantRecords(people, names.map((row) => row.name), text, L.records)
    const identities = names.length
        ? (await runStage(job, "identities", identitiesOutput, {
              instructions: identitiesInstructions(own),
              prompt: identitiesPrompt(
                  names.map((row, i) => `N${i + 1} | ${row.kind ?? "—"} | ${line(row.name)}`).join("\n"),
                  candidates.map((record, i) => `R${i + 1} | ${record.kind} | ${record.names.map(line).join(" / ")} | ${bodyOf(record)}`).join("\n"),
                  facts.filter((fact) => names.some((row) => row.facts.includes(fact))),
              ),
          })).names
        : []

    const plan = contentOf(await planDocOf(campaignId))
    const nodeCodes = new Map<string, string>()
    const planned = planTree(plan).sequence.map((node, i) => {
        const code = `${PREFIX[node.kind]}${i + 1}`
        nodeCodes.set(code, node.id)
        return `${code} | ${PLAN_KIND_LABELS[node.kind]} | ${line(node.title)} | ${line(node.summary).slice(0, 300)}`
    })
    let relate = null
    if (planned.length || bookFacts.length) {
        await progress(job, "relate", 0, 1)
        relate = await runStage(job, "relate", relateOutput, {
            instructions: relateInstructions(own),
            prompt: relatePrompt(
                [...rows.map((row) => `${row.code} | sessão | ${line(row.title)} | ${line(row.summary)}`), ...events.map((event, i) => `V${i + 1} | ${event.session} | ${line(event.title)} | ${line(event.text)}`)].join("\n"),
                planned.join("\n"),
                bookFacts.map((fact) => `${fact.code} | ${fact.kind} | ${line(fact.name) || "—"} | ${line(fact.text)}`).join("\n"),
                outline.point?.text ?? "",
            ),
        })
    }
    return {
        drafts: composeHistory({ facts, outline, sessions: rows, events, eventRecords, happened, names, identities, records: candidates, people, relate, bookFacts, plan, nodeCodes, now }),
        kinds: REBUILT,
        facts: { gaps, missing, trimmed: told.trimmed + written.trimmed },
    }
}
const PREFIX: Record<PlanKind, string> = { chapter: "C", session: "S", scene: "Q", event: "A", milestone: "K" }

/** Sessões agrupadas em pedidos de tamanho parecido: um histórico longo não depende de uma resposta só. */
async function readEvents(job: HistoryJob, rows: readonly { code: string; title: string; facts: readonly HistoryFact[] }[], records: readonly WikiRecord[], bodyOf: (record: WikiRecord) => string): Promise<EventsOutput["events"]> {
    const groups: (typeof rows)[number][][] = []
    let left = 0
    for (const row of rows) {
        const wanted = size(row.facts)
        if (!groups.length || wanted > left) {
            groups.push([])
            left = GROUP
        }
        groups.at(-1)!.push(row)
        left -= wanted
    }
    const known = records.map((record, i) => `Y${i + 1} | ${line(record.title)} | ${bodyOf(record)}`).join("\n")
    const instructions = eventsInstructions(job.settings.structurer.instructions)
    let done = 0
    const answers = await lanes(groups, job.settings.concurrency, async (group) => {
        const { events } = await runStage(job, "sessions", eventsOutput, { instructions, prompt: eventsPrompt(group, known) })
        await progress(job, "sessions", 1 + ++done, 1 + groups.length)
        return events
    })
    return answers.flat()
}
