import mongoose from "mongoose"
import type { ConclusionItemStatus, ConclusionRunState, ConclusionSection, ConclusionStage, StoryChoice, StoryStatus } from "../conclusion/constants"
import type { ConclusionSubject } from "../conclusion/schema"
import type { ConclusionSource } from "../conclusion/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { StructureFailure } from "../structure/constants"

/**
 * Desfecho da história (DND-173), só do mestre. Sem registro, a história está em andamento. O que foi publicado mora no Diário: aqui fica
 * só a ligação com a entrada.
 */
export type ConclusionDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    status: StoryStatus
    choice: StoryChoice | null
    decidedAt: number | null
    /** Sobe a cada escolha do mestre. O andamento da IA não a muda. */
    revision: number
    /** Última escolha aceita: repetir o pedido não escolhe de novo. */
    chosen?: string
    /** Sobe a cada mudança nos textos: duas janelas nunca criam dois epílogos do mesmo personagem. */
    writes: number

    state: ConclusionRunState
    failure?: StructureFailure
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    /** Rodada de sugestões. Tentar de novo depois de uma falha continua a mesma, e o que já foi pago é aproveitado. */
    round: number
    left: number
    progress: { stage: ConclusionStage; done: number; total: number }
    /** Último pedido de sugestões aceito. */
    operation?: string
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    finishedAt?: number
    /** Sugestões prontas e nada publicado ainda desde então. */
    reviewing?: number
    metered?: Metered
}
export type ConclusionItemDoc = {
    _id: string
    campaignId: string
    section: ConclusionSection
    subject: ConclusionSubject | null
    origin: "master" | "ai"
    status: ConclusionItemStatus
    title: string
    body: string
    sources: ConclusionSource[]
    edited: boolean
    order: number
    revision: number
    /** Quem criou: repetir o pedido devolve o mesmo texto. */
    operation: string
    /** A entrada do Diário que a última publicação criou, e o pedido que a publicou. */
    entryId: string | null
    published?: string
    createdAt: number
    updatedAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const conclusions = () => collection<ConclusionDoc>("campaign_conclusions"),
    conclusionItems = () => collection<ConclusionItemDoc>("campaign_conclusion_items")

export async function conclusionIndexes() {
    await Promise.all([
        conclusions().createIndex({ instance: 1, state: 1, next: 1 }),
        conclusionItems().createIndex({ campaignId: 1, section: 1, order: 1 }),
        conclusionItems().createIndex({ campaignId: 1, operation: 1 }, { unique: true, name: "one_item_per_operation" }),
        conclusionItems().createIndex({ campaignId: 1, entryId: 1 }),
    ])
}

/** Entradas do Diário que nasceram do final. Elas não são o que o grupo viveu: nenhuma leitura do vivido as cita, e nenhuma cópia as leva. */
export async function conclusionEntryIds(campaignId: string, session?: mongoose.ClientSession): Promise<string[]> {
    const rows = await conclusionItems().find({ campaignId, entryId: { $ne: null } }, { session, projection: { entryId: 1 } }).toArray()
    return rows.flatMap((row) => row.entryId ?? [])
}
