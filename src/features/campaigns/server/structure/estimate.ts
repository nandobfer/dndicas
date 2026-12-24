import { nameKey } from "../../journal/aliases"
import { condenseCalls, FACT_CHARS, USUAL_FACTS, usualMembers, type CastSize, type ReadingSize } from "../../structure/calls"
import { isSheet } from "../../structure/constants"
import type { Block } from "./blocks"
import type { Budget } from "./capacity"
import { CHARS_PER_TOKEN } from "./costs"
import { paidBlocks } from "./paid"
import { readInstructions, readPrompt } from "./prompts"
import { partition, sizeOf } from "./split"

/** Previsão comum à estruturação e às preparações: o que falta ler e os resumos do que não couber num pedido (DND-161). */
const READ_OUTPUT = 3000
const CONDENSE_OUTPUT = 3000

export interface Requested {
    input: number
    output: number
}
/** Um fato já lido: de quem ele fala, se isso rende ficha, e quanto ocupa num pedido. */
interface ReadFact {
    about: string | null
    chars: number
}
/** As leituras ainda não pagas e o tamanho do que elas rendem; de um bloco não lido, vale a média. */
export async function estimateReads(campaignId: string, blocks: readonly Block[], own: string, stage: "read" | "scope"): Promise<{ reads: Requested[]; size: ReadingSize; known: ReadFact[]; unread: number }> {
    const paid = await paidBlocks(campaignId, blocks, own, stage)
    const instructions = readInstructions(own).length
    const reads = blocks.flatMap((block, i) => (paid[i]!.owed ? [{ input: Math.ceil((instructions + readPrompt(block).length + (paid[i]!.owed === "more" ? FACT_CHARS * paid[i]!.facts.length : 0)) / CHARS_PER_TOKEN), output: READ_OUTPUT }] : []))
    const known = paid.flatMap((row) => row.facts.map((fact): ReadFact => ({ about: isSheet(fact.kind) && nameKey(fact.name) ? `${fact.kind}:${nameKey(fact.name)}` : null, chars: fact.text.length + fact.name.length + 60 })))
    const unread = paid.filter((row) => row.owed === "all").length * USUAL_FACTS
    return { reads, size: { facts: known.length + unread, chars: known.reduce((sum, fact) => sum + fact.chars, 0) + unread * FACT_CHARS }, known, unread }
}

/** O elenco previsto: do que já foi lido, os nomes, um por parte em que aparecem; do resto, a proporção comum. */
export function estimateCast(known: readonly ReadFact[], unread: number, budget: Pick<Budget, "facts" | "count">): CastSize {
    const names = (rows: readonly ReadFact[]) => new Set(rows.flatMap((row) => row.about ?? [])).size
    const rest = usualMembers(unread)
    return { listed: partition(known, (row) => row.chars, budget.facts, budget.count).reduce((sum, part) => sum + names(part), 0) + rest, sheets: names(known) + rest }
}

type Sourced = Parameters<typeof sizeOf>[0]
/** Os resumos que uma preparação paga: os dos fatos, uma vez por rodada, e o de cada texto da campanha que passa da parte dele. */
export function estimateCondensed(size: ReadingSize, others: Sourced, texts: readonly string[], room: number, budget: Budget): Requested[] {
    const facts = condenseCalls({ facts: size.facts + others.length, chars: size.chars + sizeOf(others) }, budget.facts, budget)
    const crowded = texts.reduce((sum, text) => sum + text.length, 0) > room
    const each = room / Math.max(1, texts.filter(Boolean).length)
    const context = crowded ? texts.reduce((sum, text) => sum + (text.length > each ? Math.ceil(text.length / budget.share) : 0), 0) : 0
    return Array.from({ length: facts + context }, () => ({ input: Math.ceil(budget.share / CHARS_PER_TOKEN), output: CONDENSE_OUTPUT }))
}
