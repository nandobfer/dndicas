import { PLAN_KIND_LABELS } from "../../plan/constants"
import { DIVERGENCE_LIMITS as L } from "../../divergence/constants"
import { holderOf, type Unit } from "../../divergence/graph"
import { effectAnswerSchema, matchAnswerSchema } from "../../divergence/schema"
import { readStory, type Story } from "../../divergence/story"
import type { EffectReading, MatchReading } from "../../divergence/types"
import { withoutJournalLinks } from "../journal/markdown"
import { lanes } from "../structure/reading"
import { asks, progress, type DivergenceJob } from "./job"
import { effectInstructions, effectPrompt, matchInstructions, matchPrompt, type FactLine, type UnitLine } from "./prompts"
import { targetStamp, type DivergenceSource } from "./source"

/** Etapas da análise (DND-133): ligar improvisos ao plano e ler efeitos por capítulo. Nada é gravado aqui. */
type Fact = { id: string; stamp: string; night: string; title: string; text: string }
export type Read<T> = T & { stamp: string; target: string }

const PIECES = { situation: "situação", clue: "pista", encounter: "encontro" } as const
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const plain = (text: string, max: number) => cut(withoutJournalLinks(text).trim(), max)

/** Código curto que a IA cita → o que ele é. O que ela inventar não existe aqui. */
function coded<T>(prefix: string, rows: readonly T[]) {
    const known = new Map(rows.map((row, i) => [`${prefix}${i + 1}`, row]))
    return { rows: [...known].map(([code, row]) => ({ code, row })), find: (code: string) => known.get(code.trim().toUpperCase()) }
}
const factLine = ({ code, row }: { code: string; row: Fact }): FactLine => ({ code, night: row.night, title: row.title, text: plain(row.text, 700) })
const unitLine = ({ graph: { tree } }: Story, { code, row }: { code: string; row: Unit }): UnitLine => ({
    code,
    kind: row.kind in PIECES ? PIECES[row.kind as keyof typeof PIECES] : PLAN_KIND_LABELS[row.kind as keyof typeof PLAN_KIND_LABELS].toLowerCase(),
    place: tree.ancestorsOf(row.nodeId).map((node) => node.title).reverse().join(" › "),
    title: row.title,
    text: plain(row.text, 400),
})

/** Acontecimentos que ninguém ligou ao plano: nem a revisão, nem o mestre. */
function looseFacts({ input, matchOf }: Story): Fact[] {
    return input.nights
        .flatMap((night) => night.outcomes.flatMap((row): Fact[] => (row.outcome === "improvised" && matchOf.get(row.id)?.by !== "master" ? [{ id: row.id, stamp: row.stamp, night: night.title, title: row.title, text: row.text }] : [])))
        .slice(-L.facts)
}
function allFacts({ input: { nights } }: Story): Fact[] {
    const outcomes = nights.flatMap((night) => night.outcomes.flatMap((row): Fact[] => (row.outcome === "happened" || row.outcome === "improvised" ? [{ id: row.id, stamp: row.stamp, night: night.title, title: row.title, text: row.text }] : [])))
    const changes = nights.flatMap((night) => night.changes.map((row): Fact => ({ id: row.id, stamp: row.stamp, night: night.title, title: `${row.entry}: ${row.label}`, text: `era “${row.before || "nada"}” e passou a ser “${row.after || "nada"}”` })))
    return [...outcomes.slice(-L.facts), ...changes.slice(-L.changes)]
}

/** Itens que ainda não aconteceram, a começar pelos mais próximos do ponto em que a história está. */
function candidates({ graph, states, input }: Story): Unit[] {
    const { tree } = graph
    const last = input.nights.findLast((night) => night.sessionId && tree.byId.has(night.sessionId))
    const now = last ? tree.positionOf(last.sessionId!) : 0
    return [...graph.units.values()]
        .filter((unit) => unit.kind !== "chapter" && states[unit.id] !== "lived" && states[unit.id] !== "skipped")
        .map((unit) => ({ unit, away: Math.abs(tree.positionOf(unit.nodeId) - now) }))
        .sort((a, b) => a.away - b.away)
        .slice(0, L.candidates)
        .map(({ unit }) => unit)
}

export async function readMatches(job: DivergenceJob, source: DivergenceSource): Promise<Read<MatchReading>[]> {
    // Sem as leituras anteriores: a IA não parte do que ela mesma disse antes.
    const story = readStory({ ...source, readings: { matches: [], effects: [] } })
    const facts = coded("F", looseFacts(story))
    const units = coded("P", candidates(story))
    await progress(job, "match", 0, 1)
    if (!facts.rows.length || !units.rows.length) return []
    const { links } = await asks(job)("match", matchAnswerSchema, { instructions: matchInstructions(job.settings.structurer.instructions), prompt: matchPrompt(facts.rows.map(factLine), units.rows.map((row) => unitLine(story, row))) })
    const seen = new Set<string>()
    return links.flatMap(({ fact: code, item, way, confidence, why }) => {
        const fact = facts.find(code)
        const unit = units.find(item)
        if (!fact || !unit || seen.has(fact.id)) return []
        seen.add(fact.id)
        return [{ factId: fact.id, stamp: fact.stamp, target: targetStamp(story.graph, unit, "match"), unitId: unit.id, way, confidence, why }]
    })
}

export async function readEffects(job: DivergenceJob, source: DivergenceSource): Promise<Read<EffectReading>[]> {
    const story = readStory({ ...source, readings: { matches: [], effects: [] } })
    const { graph, isPast } = story
    const facts = coded("F", allFacts(story))
    const ahead = [...graph.units.values()].filter((unit) => !isPast(unit.id) && unit.kind !== "chapter")
    const chapters = [...Map.groupBy(ahead, (unit) => holderOf(graph.tree, unit.nodeId, "chapter")?.id ?? "")]
        .map(([id, units]) => ({ chapter: graph.tree.byId.get(id), units: units.slice(0, L.candidates) }))
        .sort((a, b) => graph.tree.positionOf(a.units[0]!.nodeId) - graph.tree.positionOf(b.units[0]!.nodeId))
        .slice(0, L.chapters)
    if (!facts.rows.length || !chapters.length) return []
    let done = 0
    await progress(job, "effects", done, chapters.length)
    const found = await lanes(chapters, job.settings.concurrency, async ({ chapter, units }) => {
        const own = coded("P", units)
        const { effects } = await asks(job)("effects", effectAnswerSchema, { instructions: effectInstructions(job.settings.structurer.instructions), prompt: effectPrompt(chapter ? [chapter.title, plain(chapter.summary, 1200)].filter(Boolean).join(". ") : "Itens fora de um capítulo", facts.rows.map(factLine), own.rows.map((row) => unitLine(story, row))) })
        await progress(job, "effects", ++done, chapters.length)
        return effects.flatMap(({ fact: code, item, contradicts, confidence, why }) => {
            const fact = facts.find(code)
            const unit = own.find(item)
            return fact && unit ? [{ factId: fact.id, stamp: fact.stamp, target: targetStamp(graph, unit, "effect"), unitId: unit.id, contradicts, confidence, why }] : []
        })
    })
    return [...new Map(found.flat().map((row) => [`${row.factId}:${row.unitId}`, row])).values()]
}
