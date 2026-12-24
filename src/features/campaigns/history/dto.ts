import type { JournalEntryKind, JournalVisibilityMode } from "../journal/constants"
import type { PlanKind } from "../plan/constants"
import type { PlayWhen } from "../play/when"
import type { CostDto, StructureEstimateDto } from "../structure/dto"
import type { StructureState } from "../structure/constants"
import type { HistoryRole, HistoryStage } from "./constants"
import type { HistoryStartInput } from "./schema"
import type { HistoryItem } from "./types"
import type { SessionPlace } from "./view"

/** O que a tela recebe da reconstrução do histórico (DND-145). Só o mestre lê. */

export type HistoryItemDto = Omit<HistoryItem, "fingerprint" | "applied"> & {
    applied: { at: number; batch: string; uncertain: boolean; entry?: { id: string }; play?: { id: string } } | null
}

export interface HistoryRecordDto {
    /** `entry:<id>`, `npc:<id>` ou `character:<id>`. */
    id: string
    kind: JournalEntryKind
    title: string
    excerpt: string
    /** A entrada do diário como está agora: a revisão vai na aprovação. */
    entry: { id: string; revision: number; body: string; /** Quem lê hoje. */ visibility: JournalVisibilityMode } | null
}

export interface HistoryPlanNodeDto {
    id: string
    kind: PlanKind
    title: string
    summary: string
    depth: number
    entryId: string | null
}

export interface HistoryRunDto {
    revision: number
    mode: "build" | "future"
    state: StructureState
    failure: string | null
    config: HistoryStartInput
    progress: { stage: HistoryStage; done: number; total: number }
    gaps: { materialId: string; title: string; parts: number }[]
    missing: number
    trimmed: number
    /** Materiais com versão mais nova do que a lida. */
    outdated: number
    cost: CostDto
    round: CostDto & { stages: Partial<Record<HistoryStage, CostDto>> }
    finishedAt: string | null
}

export interface HistoryDto {
    campaignId: string
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    run: HistoryRunDto | null
    items: HistoryItemDto[]
    /** As sessões na ordem em que aconteceram. */
    sessions: SessionPlace[]
    records: HistoryRecordDto[]
    plan: { revision: number; current: string | null; nodes: HistoryPlanNodeDto[] }
    state: { revision: number; situation: string; pendingDecision: string }
    /** Título de cada fonte citada, por `tipo:id`, e o nome da parte de um material, por `material:versão:parte`. */
    sources: { titles: Record<string, string>; labels: Record<string, string> }
}

export interface HistoryChoicesDto {
    materials: { id: string; title: string; role: HistoryRole; pages: number; ready: boolean }[]
    /** Entradas do diário marcadas como acontecidas. */
    journal: number
    plays: { id: string; title: string; startedAt: number; when?: PlayWhen; analysed: boolean }[]
    analyses: { id: string; startedAt: number }[]
    notes: { id: string; title: string; excerpt: string; mine: boolean }[]
}
export type HistoryEstimateDto = StructureEstimateDto

export interface HistoryApplyDto {
    applied: string[]
    left: { id: string; reason: string; code?: string }[]
}
export interface HistoryWithdrawDto {
    withdrawn: string[]
    kept: { id: string; title: string; reason: string; whole: boolean }[]
}
