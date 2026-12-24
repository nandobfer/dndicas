import mongoose from "mongoose"
import type { CopyFailure, CopyStage, CopyState } from "../adventures/constants"
import type { CopyRequest } from "../adventures/schema"

/**
 * Cópia de preparação entre campanhas (DND-146). A própria cópia é o item da fila: enquanto não conclui, tudo o que ela separou fica em
 * `campaign_copy_docs`, e nada aparece no destino.
 */
export type CopyDoc = {
    _id: string
    instance: string
    ownerId: string
    /** `X-Operation` do pedido: repetir devolve a mesma cópia. */
    operation: string
    sourceId: string
    targetId: string
    request: CopyRequest
    state: CopyState
    stage: CopyStage
    failure?: CopyFailure
    progress: { done: number; total: number }
    /** Só contagens: nenhum nome da origem fica aqui. */
    counts: Record<string, number>
    bytes: number
    revision: number
    attempts: number
    next: number
    claim?: string
    until?: number
    createdAt: number
    updatedAt: number
    finishedAt?: number
}

/** Documento já limpo e com os ids do destino, à espera da conclusão, ou arquivo a copiar. */
export type CopyPieceDoc = {
    /** `<cópia>:<coleção ou "file">:<id no destino>`. */
    _id: string
    copyId: string
    order: number
} & (
    | { type: "doc"; collection: string; doc: Record<string, unknown> }
    | { type: "file"; from: string; to: string; done: boolean }
)

/** De onde veio cada item da campanha. Atravessa a aventura: trazer outro capítulo depois reaproveita quem já veio. */
export type CopyOriginDoc = {
    /** `<campanha>:<id de origem>`. */
    _id: string
    campaignId: string
    /** Id do item na primeira campanha em que ele existiu. */
    origin: string
    /** Id do item nesta campanha. */
    itemId: string
    collection: string
    copyId: string
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const copies = () => collection<CopyDoc>("campaign_copies"),
    copyPieces = () => collection<CopyPieceDoc>("campaign_copy_docs"),
    copyOrigins = () => collection<CopyOriginDoc>("campaign_copy_origins")

export async function adventureIndexes() {
    await Promise.all([
        copies().createIndex({ ownerId: 1, operation: 1 }, { unique: true }),
        copies().createIndex({ instance: 1, state: 1, next: 1 }),
        copies().createIndex({ ownerId: 1, updatedAt: -1 }),
        copies().createIndex({ targetId: 1, state: 1 }),
        copies().createIndex({ sourceId: 1, state: 1 }),
        copyPieces().createIndex({ copyId: 1, type: 1, order: 1 }),
        copyOrigins().createIndex({ campaignId: 1, origin: 1 }, { unique: true }),
        copyOrigins().createIndex({ campaignId: 1, itemId: 1 }),
    ])
}
