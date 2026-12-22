import type { CampaignRatio } from "@/lib/ai/providers"
import type { JournalEntryKind, JournalEntryStatus, JournalVisibilityMode } from "../journal/constants"
import type { WikiContent } from "./wiki"
import type { AnalysisAlert, AnalysisFailure, AnalysisStatus, ItemStatus, Nature } from "./constants"

/** Contratos da análise entre API e tela (DND-103). O que é só do mestre é opcional e nunca chega ao jogador. */
/** Sem `link` nem `lineId` quando a gravação não está compartilhada com quem lê: fica só o instante. */
export type AnalysisEvidence = { at: number; lineId?: string | null; link?: string }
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
    evidence: AnalysisEvidence[]
    /** Só nos destaques com ilustração pronta. */
    image?: { assetId: string }
    /** Pedido de ilustração em vigor. Só para o mestre. */
    scene?: { description: string; references: string[]; ratio: CampaignRatio; model?: string }
    /** Proposta para o diário. Só para o mestre. */
    proposal?: WikiProposal
    /** Só para o mestre. */
    review?: { status: ItemStatus; revision: number; alerts: AnalysisAlert[]; visibility: { mode: JournalVisibilityMode; memberIds: string[] }; machine: AnalysisContent | null }
}
/** Proposta diante do diário de agora: `current` é a entrada como está, e `options`, os registros possíveis. */
export type WikiProposal = Omit<WikiContent, "relations" | "options" | "base"> & {
    /** `known`: já existe uma entrada com esse nome para receber a relação. */
    relations: { name: string; label: string; known: boolean }[]
    options: { id: string; title: string; kind: JournalEntryKind; entry: boolean }[]
    current: { entryId: string; revision: number; kind: JournalEntryKind; title: string; body: string; status: JournalEntryStatus | null; published: boolean; dirty: boolean; visibility: JournalVisibilityMode } | null
    applied: { entryId: string } | null
}
/** Visão da campanha: só o publicado e visível a quem lê. `drafts` só para o mestre. */
export type SessionsOverview = {
    owner: boolean
    sessions: { recordingId: string; startedAt: number; version: number; publishedAt: number; title: string; summary: string }[]
    feats: { member: { id: string; name: string }; feats: { recordingId: string; title: string; objective: boolean }[] }[]
    hooks: { recordingId: string; section: "hook" | "mystery" | "quest"; text: string }[]
    drafts?: { recordingId: string; startedAt: number; status: AnalysisStatus; pending: number }[]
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
export type ItemCount = Partial<Record<AnalysisItem["group"], number>>
/** Versão publicada: quantos itens de cada tipo foram para os jogadores e, na que está no ar, quantos algum deles ainda vê. */
export type AnalysisVersion = { version: number; publishedAt: number; title: string; live: boolean; items: ItemCount; seen?: ItemCount }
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
    /** Da mais recente à mais antiga. */
    versions?: AnalysisVersion[]
    agent?: { available: boolean; reason: string | null }
}
