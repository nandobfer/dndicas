import type { StructureFailure } from "../structure/constants"
import type { CostDto } from "../structure/dto"
import type { DivergenceRunState, DivergenceStage } from "./constants"
import type { DivergenceSummary } from "./decisions"
import type { DivergenceResult, Night, PlanPiece } from "./types"

/** O que a tela do mestre recebe (DND-133). Módulo puro. */
export type NightDto = Pick<Night, "id" | "analysisId" | "sessionId" | "title" | "startedAt" | "when" | "finished" | "open" | "approximate">
export type SpentDto = CostDto & { stages: Partial<Record<DivergenceStage, CostDto>> }
export interface DivergenceRunDto {
    state: DivergenceRunState
    revision: number
    auto: boolean
    failure: StructureFailure | null
    progress: { stage: DivergenceStage; done: number; total: number } | null
    finishedAt: number | null
    /** Há fatos que a IA ainda não leu. */
    pending: boolean
    /** O plano mudou desde a última leitura dela. */
    planChanged: boolean
    /** O Estruturador está ligado e com conexão. */
    available: boolean
    /** O que a IA consumiu na campanha toda e só na análise atual, por etapa. O que foi aproveitado de antes não é cobrado de novo. */
    cost: SpentDto
    round: SpentDto
}
export interface DivergencesDto extends DivergenceResult {
    campaignId: string
    canEdit: boolean
    planRevision: number
    originalVersion: number | null
    nights: NightDto[]
    pieces: Pick<PlanPiece, "id" | "kind" | "title" | "nodeId">[]
    summary: DivergenceSummary
    run: DivergenceRunDto
}
