import { nameKey } from "../../journal/aliases"
import { readOutput, type ReadOutput } from "../../structure/schema"
import { STRUCTURE_LIMITS as L } from "../../structure/constants"
import { locateQuote } from "../../materials/text"
import { structureStages, type StageDoc } from "../../models/structure"
import { stageId, type StageRequest } from "./ai"
import type { Block } from "./blocks"
import { TooLong } from "./job"
import { readInstructions, readMoreInstructions, readMorePrompt, readPrompt } from "./prompts"
import { complete, divide } from "./split"

/** Leitura de um bloco dos materiais, comum à estruturação e às preparações, e o que dela já está pago. */

type FactRead = ReadOutput["facts"][number]
/** O mesmo fato, dito no mesmo lugar da fonte. Outra citação válida dele é outra origem, e continua valendo. */
const identityIn = (passages: readonly Block["passages"][number][]) => {
    const texts = new Map(passages.map((passage) => [passage.code, passage.text]))
    return (row: FactRead) => {
        const passage = row.passage.trim().toUpperCase()
        const at = locateQuote(texts.get(passage) ?? "", row.quote)
        return [passage, nameKey(row.name), nameKey(row.text), at ? `${at.start}-${at.end}` : nameKey(row.quote)].join("|")
    }
}
type AskRead = (request: StageRequest) => Promise<ReadOutput>
/**
 * Os fatos de um bloco. O pedido inteiro não mudou com a DND-161, para não ser pago de novo; se ele veio com o máximo de fatos, outro
 * traz os que faltam, e se a resposta não coube, os trechos vão em dois.
 */
export async function readBlock(block: Block, own: string, ask: AskRead): Promise<ReadOutput["facts"]> {
    const answers = await divide(block.passages, async (passages, divisible) => {
        const part = { ...block, passages: [...passages] }
        const identityOf = identityIn(passages)
        const label = (row: FactRead) => `${row.passage} | ${row.text}`
        const repeats = (row: FactRead, earlier: readonly FactRead[]) => earlier.some((other) => identityOf(other) === identityOf(row))
        const { value, full } = await complete(
            (done) => ask({ ...(done.length ? { instructions: readMoreInstructions(own), prompt: readMorePrompt(part, done.map((row) => row.replace(/^facts: /, ""))) } : { instructions: readInstructions(own), prompt: readPrompt(part) }), divisible }),
            [{ key: "facts", max: L.facts, label, repeats }],
        )
        if (full && divisible) throw new TooLong()
        return value.facts
    })
    return answers.flat()
}

class Unpaid extends Error {}
export interface PaidBlock {
    facts: ReadOutput["facts"]
    /** Falta pagar o pedido inteiro, só um complemento, ou nada. */
    owed: "all" | "more" | null
}
/** O que já foi pago de cada bloco, sem pagar mais nada. */
export async function paidBlocks(campaignId: string, blocks: readonly Block[], own: string, stage: "read" | "scope" = "read"): Promise<PaidBlock[]> {
    const instructions = readInstructions(own)
    const ids = blocks.map((block) => stageId(campaignId, stage, { instructions, prompt: readPrompt(block) }))
    const kept = new Map((await structureStages().find({ _id: { $in: ids } }).toArray()).map((row) => [row._id, row]))
    const load = async (id: string): Promise<StageDoc | null> => kept.get(id) ?? (await structureStages().findOne({ _id: id }))
    return Promise.all(
        blocks.map(async (block, i): Promise<PaidBlock> => {
            const found: ReadOutput["facts"] = []
            const first = kept.get(ids[i]!)
            if (!first) return { facts: [], owed: "all" }
            try {
                const facts = await readBlock(block, own, async (request) => {
                    const row = await load(stageId(campaignId, stage, request))
                    if (row?.refused && request.divisible) throw new TooLong()
                    const output = readOutput.safeParse(row?.output)
                    if (!output.success) throw new Unpaid()
                    found.push(...output.data.facts)
                    return output.data
                })
                return { facts, owed: null }
            } catch (error) {
                if (!(error instanceof Unpaid)) throw error
                // Falta um complemento: o que já foi lido vale assim mesmo.
                return { facts: found, owed: readOutput.safeParse(first.output).success || first.refused ? "more" : "all" }
            }
        }),
    )
}
