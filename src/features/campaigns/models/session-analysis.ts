import mongoose from "mongoose"
import type { AnalysisAlert, AnalysisFailure, AnalysisStatus, ItemStatus, Nature } from "../analysis/constants"
import type { JournalVisibilityMode } from "../journal/constants"

/**
 * Análise das sessões gravadas (DND-103). `_id` da análise = id da gravação. As etapas guardam a saída da máquina; os
 * itens guardam o que o mestre revisa; as versões são os snapshots publicados, a única fonte dos jogadores e do agente.
 */
export type AnalysisDoc = {
    _id: string
    instance: string
    campaignId: string
    createdBy: string
    status: AnalysisStatus
    revision: number
    /** Muda a cada reprocessamento: resultado de uma rodada anterior é descartado. */
    generation: number
    next: number
    claim?: string
    until?: number
    /** Transcrição com falhas, limite atingido ou ausente. */
    incomplete?: boolean
    /** Fala corrigida ou faixa nova depois da análise: o mestre decide se reprocessa. */
    stale?: boolean
    /** Versão publicada em vigor (0 = nenhuma). */
    published: number
    notifiedAt?: number
    createdAt: number
    updatedAt: number
}

export type StageDoc = {
    /** `<sessão>:<etapa>`, por exemplo `…:digest:2`. */
    _id: string
    session: string
    key: string
    state: "pending" | "done" | "failed"
    attempts: number
    next: number
    /** Etapa concluída com o mesmo hash de entrada é reaproveitada. */
    inputHash?: string
    output?: unknown
    code?: AnalysisFailure
    provider?: string
    model?: string
    usage?: { input: number; output: number; cost: number | null }
    updatedAt: number
}

/** Sem `lineId`, a evidência é um fato da mesa (rolagem ou combate) naquele instante. */
export type Evidence = { lineId: string | null; at: number }
export type ItemVisibility = { mode: JournalVisibilityMode; memberIds: string[] }
export type ItemDoc = {
    _id: string
    session: string
    campaignId: string
    group: "recap" | "analysis" | "feat" | "highlight" | "wiki"
    section: string
    /** Etapa que gerou o item. */
    stage: string
    /** Identidade estável na sessão: impede duplicar em novas tentativas. */
    fingerprint: string
    order: number
    nature?: Nature
    status: ItemStatus
    /** Conteúdo gerado, nunca reescrito pelo mestre. */
    machine: Record<string, unknown>
    /** Correção do mestre, preservada no reprocessamento. */
    edit?: Record<string, unknown>
    evidence: Evidence[]
    alerts: AnalysisAlert[]
    visibility: ItemVisibility
    revision: number
    updatedAt: number
}

export type AnalysisVersionDoc = {
    /** `<sessão>:<versão>`. */
    _id: string
    session: string
    campaignId: string
    version: number
    publishedAt: number
    publishedBy: string
    title: string
    items: (Pick<ItemDoc, "_id" | "group" | "section" | "order" | "nature" | "evidence" | "visibility"> & { content: Record<string, unknown> })[]
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>("campaign_session_" + name)
export const analyses = () => collection<AnalysisDoc>("analyses"),
    stages = () => collection<StageDoc>("analysis_stages"),
    items = () => collection<ItemDoc>("analysis_items"),
    versions = () => collection<AnalysisVersionDoc>("analysis_versions")

export async function analysisIndexes() {
    await Promise.all([
        analyses().createIndex({ instance: 1, status: 1, next: 1 }),
        analyses().createIndex({ campaignId: 1, published: 1 }),
        stages().createIndex({ session: 1, key: 1 }, { unique: true }),
        items().createIndex({ session: 1, group: 1, fingerprint: 1 }, { unique: true }),
        items().createIndex({ session: 1, status: 1 }),
        versions().createIndex({ session: 1, version: -1 }, { unique: true }),
        versions().createIndex({ campaignId: 1, publishedAt: -1 }),
    ])
}
