import type { PregenBalance, PregenStats } from "./balance"
import type { PregenFailure, PregenPart, PregenState } from "./constants"

export interface PregenSpentDto {
    /** Nulo: há chamada sem preço conhecido. */
    usd: number | null
    /** Chamadas que saíram e não têm valor. */
    unknown: number
    calls: number
}
export interface PregenPartDto {
    state: PregenState
    failure: string | null
    code: PregenFailure | null
    problems: string[]
    /** O mestre mudou o que a IA escreveu. */
    edited: boolean
    /** A ficha foi refeita depois deste texto. */
    stale: boolean
}
export interface PregenDraftDto {
    id: string
    revision: number
    batchId: string
    /** Personagem no banco. Nulo enquanto a ficha não existe. */
    pregenId: string | null
    sheetRevision: number | null
    name: string
    summary: string
    photo: string | null
    approved: boolean
    busy: boolean
    parts: Record<PregenPart, PregenPartDto>
    /** Impedem a aprovação. */
    blocks: string[]
    warnings: string[]
    /** Falta só o retrato: dá para usar sem ele. */
    portraitMissing: boolean
    /** O retrato está marcado como "Só mestre". */
    exposure: boolean
    ready: boolean
    /** Já está com os jogadores ou foi escolhido: refazer está fechado. */
    locked: boolean
    stats: PregenStats | null
    spent: PregenSpentDto | null
}
export interface PregenBatchDto {
    id: string
    revision: number
    count: number
    level: number
    state: "running" | "failed" | "stopped" | "ready"
    failure: string | null
    createdAt: string
    spent: PregenSpentDto | null
}
export interface PregenDraftsDto {
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    images: boolean
    defaults: { count: number | null; level: number | null }
    batches: PregenBatchDto[]
    drafts: PregenDraftDto[]
    balance: PregenBalance | null
}
export interface PregenEstimateDto {
    characters: number
    images: number
    /** O que já existe na preparação e a IA vai usar. */
    uses: string[]
    usd: number | null
    generator: boolean
}
export interface PregenApprovalDto {
    approved: string[]
    refused: { id: string; name: string; reasons: string[]; code: "blocked" | "conflict" | "exposure" }[]
    drafts: PregenDraftsDto
}
