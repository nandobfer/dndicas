import { conclusionAnswerSchema } from "../../conclusion/answers"
import { CONCLUSION_LIMITS as L } from "../../conclusion/constants"
import type { ConclusionSubject } from "../../conclusion/schema"
import type { ConclusionSource } from "../../conclusion/types"
import { readOutput } from "../../history/schema"
import type { ConclusionItemDoc } from "../../models/conclusion"
import { analyses } from "../../models/session-analysis"
import { readInstructions, readPrompt } from "../history/prompts"
import { loadPlays, loadReading } from "../history/sources"
import { StageError } from "../structure/job"
import type { FactRow } from "../structure/prompts"
import { lanes } from "../structure/reading"
import { asks, progress, type ConclusionJob } from "./job"
import { writeInstructions, writePrompt } from "./prompts"
import { loadPeople } from "./people"

export type Proposal = Pick<ConclusionItemDoc, "section" | "subject" | "title" | "body" | "sources">
type LivedFact = FactRow & { source: ConclusionSource }

/** O que o grupo viveu, sem escolha do mestre: o Diário marcado como acontecido, as partidas e as análises aprovadas. Nada foi preciso gravar. */
async function readFacts(job: ConclusionJob): Promise<LivedFact[]> {
    const campaignId = job.doc._id
    const plays = await loadPlays(campaignId)
    const analysed = await analyses().find({ campaignId }, { projection: { _id: 1 } }).toArray()
    const { blocks } = await loadReading(campaignId, job.doc.ownerId, { materials: [], journal: true, plays: plays.map((play) => play._id), analyses: analysed.map((row) => row._id), notes: [] }, plays)
    if (!blocks.length) throw new StageError("empty", true)
    const instructions = readInstructions(job.settings.structurer.instructions)
    let done = 0
    await progress(job, "read", 0, blocks.length)
    const groups = await lanes(blocks, job.settings.concurrency, async (block) => {
        const { facts } = await asks(job)("conclusion-read", readOutput, { instructions, prompt: readPrompt(block) })
        await progress(job, "read", ++done, blocks.length)
        const byCode = new Map(block.passages.map((passage) => [passage.code, passage]))
        return facts.flatMap(({ kind, name, text, passage: code, quote }): LivedFact[] => {
            const passage = byCode.get(code.trim().toUpperCase())
            // Sem a citação no texto original, o fato não existe.
            const source = passage?.cite(quote)
            if (!passage || !source || source.kind === "material" || source.kind === "note") return []
            return [{ code: "", kind, name, text, label: passage.label, source: { kind: source.kind, id: source.id, label: passage.label, quote: source.quote.slice(0, L.quote) } }]
        })
    })
    return groups.flat()
}

const size = (fact: FactRow) => fact.text.length + fact.name.length + fact.label.length + 20
/** O fim da história importa mais: o que não couber sai do começo, e a tela diz quantos. */
function latest(facts: readonly LivedFact[]): LivedFact[] {
    let room: number = L.facts
    let from = facts.length
    while (from > 0 && size(facts[from - 1]!) <= room) room -= size(facts[--from]!)
    return facts.slice(from)
}

const at = <T>(rows: readonly T[], letter: string, code: string): T | undefined => {
    const found = new RegExp(`^${letter}(\\d+)$`, "i").exec(code.trim())?.[1]
    return found ? rows[Number(found) - 1] : undefined
}

export async function propose(job: ConclusionJob): Promise<{ proposals: Proposal[]; left: number }> {
    const lived = await readFacts(job)
    if (!lived.length) throw new StageError("empty", true)
    const facts = latest(lived).map((fact, i) => ({ ...fact, code: `E${i + 1}` }))
    const { characters, npcs } = await loadPeople(job.doc._id)
    const told = npcs.slice(0, L.npcs)
    await progress(job, "write", 0, 1)
    const answer = await asks(job)("conclusion-write", conclusionAnswerSchema, {
        instructions: writeInstructions(job.settings.structurer.instructions),
        prompt: writePrompt(facts, characters.map((row) => row.name), told.map((row) => row.name)),
    })
    const make = (section: Proposal["section"], row: { title: string; text: string; facts: string[] }, subject: ConclusionSubject | null = null): Proposal[] => {
        const cited = [...new Set(row.facts.flatMap((code) => at(facts, "E", code)?.source ?? []))]
        // O epílogo é criação e aparece marcado como tal; todo o resto precisa do que foi vivido.
        return cited.length || section === "epilogue" ? [{ section, subject, title: row.title, body: row.text, sources: cited }] : []
    }
    const proposals = [
        ...(answer.summary ? make("summary", answer.summary) : []),
        ...answer.consequences.flatMap((row) => make("consequence", row)),
        ...answer.npcs.flatMap((row) => {
            const npc = at(told, "N", row.npc)
            return npc ? make("npc", row, { kind: "npc", id: npc.id }) : []
        }),
        ...answer.moments.flatMap((row) => make("moment", row)),
        ...answer.epilogues.flatMap((row) => {
            const character = at(characters, "C", row.character)
            return character ? make("epilogue", row, { kind: "character", id: character.id }) : []
        }),
    ]
    if (!proposals.length) throw new StageError("invalid")
    return { proposals, left: lived.length - facts.length }
}
