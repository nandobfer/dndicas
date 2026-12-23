import mongoose from "mongoose"
import type { AnalysisAlert, AnalysisFailure, AnalysisStatus, ItemStatus, Nature } from "../analysis/constants"
import type { EvidenceOrigin } from "../analysis/origins"
import type { JournalVisibilityMode } from "../journal/constants"
import type { CampaignRatio } from "@/lib/ai/providers"

/**
 * Análise das sessões (DND-103). `_id` da análise = id da gravação ou, sem gravação, o da partida (DND-132). As etapas guardam a saída da máquina; os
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
    /** Só nas ilustrações, que têm fila própria: a instância e a geração do pedido (`ItemImage.generation`). */
    instance?: string
    generation?: number
    updatedAt: number
}

/**
 * Sem `lineId` nem `from`, a evidência é um fato da mesa (rolagem ou combate) naquele instante. `recording` só aparece quando não é a
 * gravação que dá o id à análise; `null`: nada foi gravado ali. `ref` identifica o trecho escrito, que não tem fala.
 */
export type Evidence = { lineId: string | null; at: number; recording?: string | null; from?: EvidenceOrigin; ref?: string }
/** Ilustração de um destaque. `assetId` é a imagem em uso; `generation` muda a cada pedido, nunca numa retomada. */
export type ItemImage = {
    generation: number
    description: string
    references: string[]
    ratio: CampaignRatio
    assetId?: string
    model?: string
}
export type ItemVisibility = { mode: JournalVisibilityMode; memberIds: string[] }
export type ItemDoc = {
    _id: string
    session: string
    campaignId: string
    group: "recap" | "analysis" | "feat" | "highlight" | "wiki" | "plan" | "state" | "outside"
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
    /** Só nos destaques. */
    image?: ItemImage
    /** Só nas propostas: a entrada do diário que a aprovação criou ou atualizou. */
    applied?: { entryId: string; at: number }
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
    items: (Pick<ItemDoc, "_id" | "group" | "section" | "order" | "nature" | "evidence" | "visibility"> & { content: Record<string, unknown>; image?: { assetId: string } })[]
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
        items().createIndex({ campaignId: 1, "image.assetId": 1 }, { sparse: true }),
        stages().createIndex({ instance: 1, state: 1, next: 1 }, { partialFilterExpression: { instance: { $exists: true } } }),
        versions().createIndex({ session: 1, version: -1 }, { unique: true }),
        versions().createIndex({ campaignId: 1, publishedAt: -1 }),
        versions().createIndex({ campaignId: 1, "items.image.assetId": 1 }, { sparse: true }),
    ])
}
