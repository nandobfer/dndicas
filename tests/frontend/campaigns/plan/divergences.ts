import type { DivergencesDto } from "@/features/campaigns/divergence/dto"
import type { DivergenceInput } from "@/features/campaigns/divergence/types"
import { summaryOf } from "@/features/campaigns/divergence/decisions"
import { detect, input } from "../../../backend/campaigns/divergence/build"
import { plan } from "../../../backend/campaigns/plan/build"

const NOTHING_SPENT = { usd: 0, calls: 0, stages: {} }

/** A resposta de `/divergences` com as regras de verdade por trás. */
export function divergencesDto(value: DivergenceInput, run: Partial<DivergencesDto["run"]> = {}): DivergencesDto {
    const result = detect(value)
    return {
        ...result,
        campaignId: "c1",
        canEdit: true,
        planRevision: 4,
        originalVersion: 1,
        nights: value.nights.map(({ id, analysisId, sessionId, title, startedAt, when, finished, open, approximate }) => ({ id, analysisId, sessionId, title, startedAt, when, finished, open, approximate })),
        pieces: value.pieces.map(({ id, kind, title, nodeId }) => ({ id, kind, title, nodeId })),
        summary: summaryOf(result.divergences),
        run: { state: "ready", revision: 3, auto: true, failure: null, progress: null, finishedAt: null, pending: false, planChanged: false, available: true, cost: NOTHING_SPENT, round: NOTHING_SPENT, ...run },
    }
}
/** Nada jogado ainda: a tela é a do plano. */
export const noDivergences = () => divergencesDto(input(plan(), []))
