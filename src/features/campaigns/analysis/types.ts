import type { CampaignRatio } from "@/lib/ai/providers"
import type { JournalVisibilityMode } from "../journal/constants"
import type { AnalysisAlert, AnalysisFailure, AnalysisStatus, ItemStatus, Nature } from "./constants"

/** Contratos da análise entre API e tela (DND-103). O que é só do mestre é opcional e nunca chega ao jogador. */
export type AnalysisEvidence = { at: number; lineId: string | null; link: string }
export type AnalysisContent = {
    title?: string
    text?: string
    about?: string
    reason?: string
    /** Feito objetivo: chave, critério e valor (ms no tempo de fala). */
    key?: string
    criterion?: string
    value?: number
    members?: { id: string; name: string }[]
}
export type AnalysisItem = {
    id: string
    group: "recap" | "analysis" | "feat" | "highlight" | "wiki"
    section: string
    nature?: Nature
    content: AnalysisContent
    /** Vazia quando a gravação não está compartilhada com quem lê. */
    evidence: AnalysisEvidence[]
    /** Só nos destaques com ilustração pronta. */
    image?: { assetId: string }
    /** Pedido de ilustração em vigor. Só para o mestre. */
    scene?: { description: string; references: string[]; ratio: CampaignRatio; model?: string }
    /** Só para o mestre. */
    review?: { status: ItemStatus; revision: number; alerts: AnalysisAlert[]; visibility: { mode: JournalVisibilityMode; memberIds: string[] }; machine: AnalysisContent | null }
}
/** Imagem que pode orientar uma ilustração: retrato de personagem ou NPC, ou anexo de um Local. */
export type SceneReference = { id: string; name: string; kind: "character" | "npc" | "location" }
export type AnalysisStage = {
    key: string
    state: "pending" | "done" | "failed"
    /** Ainda vai tentar sozinha. */
    retrying: boolean
    attempts: number
    code?: AnalysisFailure
    model?: string
    usage?: { input: number; output: number; cost: number | null }
    /** Aguardando cota: quando tenta de novo sozinha. */
    next?: number
}
export type SessionAnalysis = {
    recordingId: string
    startedAt: number
    owner: boolean
    /** `none` = nunca iniciada; o jogador só recebe `published` ou `none`. */
    status: AnalysisStatus | "none" | "published"
    published: number
    items: AnalysisItem[]
    message?: string
    /** Só para o mestre. */
    revision?: number
    stale?: boolean
    incomplete?: boolean
    stages?: AnalysisStage[]
    agent?: { available: boolean; reason: string | null }
}
