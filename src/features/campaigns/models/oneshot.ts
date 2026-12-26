import mongoose from "mongoose"
import type { OneShotPause, OneShotRunState, OneShotStep } from "../oneshot/constants"
import type { Metered } from "../preparation-telemetry-catalog"
import type { ReadyLevel, StepResult } from "../ready/constants"
import type { CampaignResult } from "../telemetry-catalog"
import type { StructureStartInput } from "../structure/schema"

/**
 * A rodada de "Preparar one-shot" (DND-174). Guarda só as escolhas do mestre, o que já foi pedido e o previsto: o andamento sai de cada
 * recurso. Uma por campanha.
 */
export interface OneShotRunDoc {
    /** A campanha. */
    _id: string
    ownerId: string
    instance: string
    operation: string
    state: OneShotRunState
    level: ReadyLevel
    story: StructureStartInput | null
    limitUsd: number | null
    /** Seguir sem a leitura com IA que os materiais ainda pedem. */
    unread: boolean
    /** Onde a rodada está. */
    step: OneShotStep | null
    pause: { kind: OneShotPause; usd: number | null } | null
    failure: string | null
    /** Revisão que cada recurso tinha quando foi pedido, gravada antes do pedido. Igual à de agora: ele não chegou a sair. */
    asked: Record<string, number>
    /** A preparação dos recursos de cada sessão. `seen`: a fila a recebeu; outra que venha depois é do mestre. `again`: ao parar, pede de novo o que falhou nela. `after`: a desta rodada que ela continua. `results`: o que as etapas dela deixaram, somando as que Continuar substituiu. */
    resources: Record<string, { operation: string; seen: boolean; again?: true; after?: string; results?: Record<string, StepResult> }>
    /** Previsto de cada pedido feito. Nulo: sem preço conhecido. */
    estimates: { step: OneShotStep; usd: number | null; partial?: boolean }[]
    /** O gasto que a coleta já contou: continuar uma rodada não o soma de novo. */
    billed: { charged: number; estimated: number; unknown: number }
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    /** Quantas vezes Continuar retomou esta operação. O pedido feito sobre uma vez anterior não vale para a de agora. */
    turn?: number
    /** Os resultados que a coleta já contou: continuar é a mesma operação, e repetir um deles não conta de novo. */
    counted?: CampaignResult[]
    /** Quando a Conferência ficou sem pendência depois da rodada: a coleta conta uma vez. */
    readyAt?: number
    /** Só para a coleta. */
    metered?: Metered
}
export const oneShotRuns = () => mongoose.connection.collection<OneShotRunDoc>("campaign_one_shot_runs")

export async function oneShotIndexes() {
    await oneShotRuns().createIndex({ instance: 1, state: 1, next: 1 })
}
