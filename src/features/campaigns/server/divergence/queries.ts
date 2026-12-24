import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { summaryOf } from "../../divergence/decisions"
import { detectDivergences } from "../../divergence/detect"
import type { DivergenceRunDto, DivergencesDto } from "../../divergence/dto"
import type { DivergenceResult } from "../../divergence/types"
import { divergenceRuns } from "../../models/divergences"
import type { Master } from "../materials/access"
import { factsHash, loadDivergenceSource, planHash, type DivergenceSource } from "./source"

/** Leitura das divergências (DND-133): as regras são refeitas a cada vez, e nada é gravado. */
const hasFacts = ({ nights }: Pick<DivergenceSource, "nights">) => nights.some((night) => night.changes.length || night.outcomes.some((row) => row.outcome === "happened" || row.outcome === "improvised"))

async function runDto(source: DivergenceSource): Promise<DivergenceRunDto> {
    const [run, available] = await Promise.all([
        divergenceRuns().findOne({ _id: source.campaignId }),
        loadCampaignStructurer().then(({ settings }) => structurerAvailability(settings)).then((row) => row.available, () => false),
    ])
    const busy = run?.state === "waiting" || run?.state === "running"
    return {
        state: run?.state ?? "idle",
        revision: run?.revision ?? 0,
        auto: run?.auto ?? true,
        failure: run?.state === "failed" ? (run.failure ?? "internal") : null,
        progress: run?.state === "running" ? run.progress : null,
        finishedAt: run?.finishedAt ?? null,
        pending: !busy && hasFacts(source) && run?.facts !== factsHash(source),
        planChanged: !busy && run?.plan !== undefined && run.plan !== planHash(source),
        available,
    }
}

export const toResult = (source: DivergenceSource): DivergenceResult => detectDivergences(source)

export async function readDivergences(master: Master): Promise<DivergencesDto> {
    const source = await loadDivergenceSource(master.campaignId)
    const result = toResult(source)
    return {
        ...result,
        campaignId: master.campaignId,
        canEdit: master.status === "active",
        planRevision: source.plan.revision,
        originalVersion: source.plan.originalVersion,
        nights: source.nights.map(({ id, analysisId, sessionId, title, startedAt, finished, open, approximate }) => ({ id, analysisId, sessionId, title, startedAt, finished, open, approximate })),
        pieces: source.pieces.map(({ id, kind, title, nodeId }) => ({ id, kind, title, nodeId })),
        summary: summaryOf(result.divergences),
        run: await runDto(source),
    }
}
