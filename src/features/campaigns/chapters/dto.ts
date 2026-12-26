import type { ChapterScope } from "../models/chapters"
import type { PlanLevels, PlanSession } from "../plan/schema"
import type { StructureFreedom, StructureState } from "../structure/constants"
import type { CostDto, StructureDto, StructureRecordDto } from "../structure/dto"
import type { ChapterStage } from "./constants"
import type { ChapterImpact } from "./impacts"
import type { ChapterPreview, PartPlace } from "./preview"
import type { SessionUnit } from "./sessions"
import type { CampaignFormat } from "../format/constants"
import type { CampaignDefaults } from "../format/schema"
import type { ChapterPart, ChapterShot, PartContent, PlanPacing, SessionOption } from "./types"

/** O que a tela recebe da preparação de capítulos (DND-129). Só o mestre lê. */

export interface ScopeDto extends Pick<ChapterScope, "materialId" | "version" | "from" | "to"> {
    title: string
}

export interface ChapterRunDto {
    chapterId: string
    revision: number
    state: StructureState
    failure: string | null
    progress: { stage: ChapterStage; done: number; total: number }
    batch: string
    /** Capítulos do lote pelos quais este ainda espera. */
    waiting: string[]
    /** Capítulos do lote que falharam ou foram parados: este seguiu sem o que eles trariam. */
    alone: string[]
    redoing: string | null
    cost: CostDto
    round: CostDto & { stages: Partial<Record<ChapterStage, CostDto>> }
    startedAt: string
    finishedAt: string | null
    appliedAt: string | null
}

export interface PartyDto {
    count: number
    from: number
    to: number
}

export interface ChaptersDto {
    campaignId: string
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    /** O que o mestre escolheu da última vez ou, sem isso, a duração prevista na campanha. */
    pacing: PlanPacing | null
    /** Duração por sessão prevista na campanha (DND-167). Nula: o mestre não sabe. */
    planned: number | null
    /** O previsto na campanha agora (DND-169). */
    planning: { format: CampaignFormat; defaults: CampaignDefaults }
    /** Quanto duraram as últimas sessões gravadas. */
    recent: { minutes: number; sessions: number } | null
    party: PartyDto | null
    runs: ChapterRunDto[]
}

export type ChapterPartDto = Omit<ChapterPart, "machine" | "edit" | "update" | "take" | "last"> & {
    place: PartPlace
    /** O que vale agora: a proposta ou, se o mestre mudou depois, o texto do plano. */
    content: PartContent
    /** Texto da IA, quando o mestre mudou algo. */
    original: PartContent | null
    /** Como ficaria com a atualização, e se ela entra ao aplicar. */
    update: PartContent | null
    takes: boolean
    /** Ficha aplicada: a entrada do diário. */
    entryId: string | null
}

export interface ChapterDto {
    campaignId: string
    canEdit: boolean
    planRevision: number
    title: string
    run: ChapterRunDto
    config: PlanPacing & { freedom: StructureFreedom; scopes: ScopeDto[]; guidance: string }
    /** O tempo da one-shot que cabe a este capítulo; nulo na campanha convencional e nas preparações anteriores à DND-169. */
    oneShot: ChapterShot | null
    /** Se a aventura começa e termina neste capítulo. */
    ends: { first: boolean; last: boolean }
    planning: { format: CampaignFormat; defaults: CampaignDefaults }
    gaps: { materialId: string; title: string; parts: number }[]
    trimmed: number
    parts: ChapterPartDto[]
    units: SessionUnit[]
    options: SessionOption[]
    chosen: string | null
    /** Do que está escolhido, por sessão. */
    estimates: Record<string, PlanSession>
    preview: ChapterPreview
    impacts: ChapterImpact[]
    records: StructureRecordDto[]
    sources: StructureDto["sources"]
}

export interface ChapterEstimateDto {
    chapters: {
        id: string
        scopes: ScopeDto[]
        calls: number
        usd: number | null
        /** O nível do grupo não combina com o do capítulo. */
        warning: string | null
    }[]
    calls: number
    usd: number | null
}

/** Aviso quando o grupo está fora da faixa de níveis do capítulo. */
export function levelWarning(party: PartyDto | null, levels: PlanLevels | null): string | null {
    if (!party || !levels || (party.from <= levels.to && party.to >= levels.from)) return null
    const range = (from: number, to: number) => (from === to ? `nível ${from}` : `níveis ${from} a ${to}`)
    return `O grupo está no ${range(party.from, party.to).replace("níveis", "intervalo dos níveis")}, e o capítulo foi pensado para ${range(levels.from, levels.to)}.`
}
