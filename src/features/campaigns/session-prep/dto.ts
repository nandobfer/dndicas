import type { ChaptersDto, ScopeDto } from "../chapters/dto"
import type { ScopeInput } from "../chapters/schema"
import type { PlanPacing } from "../chapters/types"
import type { JournalAttachmentDto, JournalMentionDto } from "../journal/types"
import type { StructureFreedom, StructureState } from "../structure/constants"
import type { CostDto, StructureDto } from "../structure/dto"
import type { RouteBrief } from "../session-routes/dto"
import type { PrepStage, PrepVersionKind } from "./constants"
import type { PrepResource } from "./resources"
import type { PrepBlock } from "./types"
import type { PrepTiming, SessionPlace } from "./timing"

/** O que a tela recebe da preparação de sessões (DND-130). Só o mestre lê. */

export interface PrepRunDto {
    sessionId: string
    revision: number
    state: StructureState
    failure: string | null
    progress: { stage: PrepStage; done: number; total: number }
    /** O mestre começou o roteiro à mão e a IA ainda não passou por ele. */
    manual: boolean
    /** Sessões do lote pelas quais esta ainda espera. */
    waiting: string[]
    /** Sessões do lote que falharam ou foram paradas: esta seguiu sem o que elas trariam. */
    alone: string[]
    rewriting: { type: "scene" | "block"; id: string } | null
    cost: CostDto
    round: CostDto & { stages: Partial<Record<PrepStage, CostDto>> }
    startedAt: string
    finishedAt: string | null
}

export interface PrepSessionDto {
    id: string
    title: string
    summary: string
    chapter: { id: string; title: string }
    /** Já aconteceu ou está acontecendo. */
    lived: boolean
    scenes: number
    /** Trechos escritos. */
    blocks: number
    /** No caminho em uso. */
    timing: PrepTiming
    /** Nulo: a sessão segue o roteiro como ele é (DND-175). */
    route: RouteBrief | null
    /** Trechos das fontes que valeram na última preparação; vazio também é escolha. Nulo: nunca foi preparada. */
    scopes: ScopeInput[] | null
    /** Destes trechos, os de uma versão que não está mais na campanha: o mestre escolhe de novo antes de preparar. */
    lost: Pick<ScopeInput, "materialId" | "version">[]
    run: PrepRunDto | null
}
export type SessionPrepsDto = Pick<ChaptersDto, "campaignId" | "canEdit" | "ai" | "pacing" | "planned" | "recent" | "party"> & {
    houseRules: string
    sessions: PrepSessionDto[]
}

export interface PrepSceneDto {
    id: string
    title: string
    summary: string
    involved: string[]
    /** Já foi jogada: não muda mais. */
    played: boolean
    resources: PrepResource[]
}
export type PrepBlockDto = Omit<PrepBlock, "sessionId" | "home" | "removed">
export interface SessionPrepDto {
    campaignId: string
    canEdit: boolean
    planRevision: number
    session: { id: string; title: string; summary: string; chapter: { id: string; title: string }; lived: boolean; happened: boolean }
    run: PrepRunDto | null
    config: PlanPacing & { freedom: StructureFreedom; scopes: ScopeDto[]; guidance: string }
    gaps: { materialId: string; title: string; parts: number }[]
    trimmed: number
    scenes: PrepSceneDto[]
    blocks: PrepBlockDto[]
    /** No caminho em uso. */
    timing: PrepTiming
    /** Nulo: a sessão segue o roteiro como ele é (DND-175). */
    route: RouteBrief | null
    /** O lugar da sessão na one-shot; nulo na campanha convencional. */
    place: SessionPlace | null
    /** Registros da campanha citados e nomes do catálogo (`tipo:id`). O que foi excluído não vem. */
    entries: JournalMentionDto[]
    catalog: Record<string, string>
    /** Imagens da biblioteca que os textos mostram, e miniaturas do catálogo por `Tipo:id`. */
    images: JournalAttachmentDto[]
    catalogImages: Record<string, string>
    sources: StructureDto["sources"]
}

export interface PrepEstimateDto {
    sessions: { id: string; scopes: ScopeDto[]; calls: number; usd: number | null }[]
    calls: number
    usd: number | null
}

export interface PrepVersionDto {
    version: number
    kind: PrepVersionKind
    name: string
    createdAt: string
    scenes: number
    blocks: number
}
export type PrepVersionDetailDto = PrepVersionDto & Pick<SessionPrepDto, "entries" | "catalog" | "images" | "catalogImages"> & { script: { scenes: Pick<PrepSceneDto, "id" | "title" | "summary">[]; blocks: PrepBlockDto[] } }
