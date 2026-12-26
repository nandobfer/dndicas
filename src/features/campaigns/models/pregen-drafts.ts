import mongoose from "mongoose"
import type { PregenFailure } from "../pregens/constants"
import type { PregenAsked, PregenConcept, PregenContext, PregenParts } from "../pregens/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { Budget } from "../server/structure/capacity"

/**
 * Personagens escritos pela IA (DND-170), só do mestre. O lote decide quem é o grupo, uma vez; cada personagem é um item da fila e anda,
 * falha e é retomado sozinho. A ficha em si é um `campaign_pregens` em revisão.
 */
export interface Queued {
    _id: string
    campaignId: string
    instance: string
    ownerId: string
    /** Muda a cada ação do mestre e a cada fim de etapa. */
    revision: number
    busy: boolean
    attempts: number
    next: number
    claim?: string
    until?: number
    /** Só para a coleta (DND-147). */
    metered?: Metered
    createdAt: number
    updatedAt: number
}
export interface PregenBatchDoc extends Queued {
    operation: string
    count: number
    level: number
    idea: string
    ideas: string[]
    portraits: boolean
    state: "running" | "ready" | "failed" | "stopped"
    failure: PregenFailure | null
    round: number
    context: PregenContext | null
    budget?: Budget
    asked?: PregenAsked[]
    /** O mestre tirou da tela o lote que não terminou. */
    dismissed?: boolean
}
export interface PregenDraftDoc extends Queued {
    batchId: string
    n: number
    level: number
    status: "draft" | "approved" | "discarded"
    /** O pedido que aprovou. `counted`: o resultado dele já está na telemetria, e isso vale mesmo depois que o marcador do pedido expira. */
    approval?: { operation: string; counted?: boolean }
    concept: PregenConcept | null
    idea: string
    /** Contexto lido de novo, quando o mestre refaz uma parte. Ausente: vale o do lote. */
    context?: PregenContext | null
    budget?: Budget
    conceptRound: number
    pregenId: string | null
    /** O que a etapa pública escreveu para o retrato. */
    look: string
    /** O que saiu do catálogo e foi trocado antes de a ficha ser criada, para o mestre conferir. */
    swapped?: string[]
    parts: PregenParts
    asked?: PregenAsked[]
}

export const pregenBatches = () => mongoose.connection.collection<PregenBatchDoc>("campaign_pregen_batches")
export const pregenDrafts = () => mongoose.connection.collection<PregenDraftDoc>("campaign_pregen_drafts")

export async function pregenDraftIndexes() {
    await Promise.all([
        pregenBatches().createIndex({ campaignId: 1, operation: 1 }, { unique: true }),
        pregenBatches().createIndex({ instance: 1, busy: 1, next: 1 }),
        pregenDrafts().createIndex({ batchId: 1, n: 1 }, { unique: true }),
        pregenDrafts().createIndex({ campaignId: 1, status: 1, createdAt: 1 }),
        pregenDrafts().createIndex({ instance: 1, busy: 1, next: 1 }),
        pregenDrafts().createIndex({ pregenId: 1 }),
    ])
}
