import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import type { OneShotDto, OneShotEstimateDto, OneShotRunDto } from "../../oneshot/dto"
import { currentStage, laterSteps, looksOneShot, nextOneShotAction, oneShotStages, readiness, sessionRows, usable } from "../../oneshot/rules"
import type { OneShotScope } from "../../oneshot/schema"
import { READY_KINDS, STEP_RESULTS } from "../../ready/constants"
import { STRUCTURE_FAILURES } from "../../structure/constants"
import type { Master } from "../materials/access"
import { estimateReading } from "../materials/queries"
import { materials, versions } from "../../models/materials"
import { estimateReady } from "../ready/queries"
import { loadPlanning } from "../defaults"
import { requireOneShot } from "./commands"
import { markUsable } from "./milestone"
import { requestOf } from "./requests"
import { leftBy, loadOneShot, needsStory, readingOf, stagesOf, type OneShotLoaded } from "./sources"
import { spentOrUnknown } from "./spending"

/** Leituras da one-shot (DND-174), só para o mestre. A posse, a ideia e o estado interno não saem do servidor. */

/** Só as preparações que esta rodada pediu: a que o mestre abriu na Conferência aparece lá. */
function resultsOf({ resources }: NonNullable<OneShotLoaded["run"]>, ready: OneShotLoaded["ready"]): OneShotRunDto["results"] {
    const rows = Object.entries(resources).flatMap(([id, { operation, results }]) => {
        return Object.entries({ ...results, ...leftBy(ready.get(id), operation) })
    })
    return READY_KINDS.flatMap((kind) =>
        STEP_RESULTS.flatMap((result) => {
            const count = rows.filter(([key, other]) => other === result && key.split(":")[0] === kind).length
            return count ? [{ kind, result, count }] : []
        }),
    )
}

async function runDto(run: NonNullable<OneShotLoaded["run"]>, ready: OneShotLoaded["ready"]): Promise<OneShotRunDto> {
    const { usd, unknown } = await spentOrUnknown(run._id, run.startedAt)
    return {
        id: run.operation,
        state: run.state,
        level: run.level,
        limitUsd: run.limitUsd,
        step: run.step,
        pause: run.pause,
        failure: run.failure,
        estimated: { usd: run.estimates.reduce((sum, row) => sum + (row.usd ?? 0), 0), partial: run.estimates.some((row) => row.usd === null || row.partial) },
        spent: { usd, unknown },
        results: resultsOf(run, ready),
        startedAt: new Date(run.startedAt).toISOString(),
    }
}

/** A aventura one-shot da biblioteca (DND-182): o que está pronto, sem próximo passo nem rodada. Não consulta a IA nem marca nada. */
async function readLibrary(master: Master): Promise<OneShotDto> {
    const loaded = await loadOneShot(master)
    const sessions = sessionRows(loaded.sources)
    return {
        campaignId: master.campaignId,
        canEdit: master.status === "active",
        ai: { available: false, reason: null },
        needsStory: needsStory(loaded),
        stages: stagesOf({ ...loaded, run: null }),
        sessions,
        chapters: loaded.sources.chaptersInPlan,
        ...readiness(sessions),
        next: null,
        run: null,
    }
}

export async function readOneShot(master: Master): Promise<OneShotDto> {
    if (master.kind === "adventure" && looksOneShot(await loadPlanning(master.campaignId))) return readLibrary(master)
    await requireOneShot(master)
    const [loaded, ai] = await Promise.all([loadOneShot(master), loadCampaignStructurer().then(({ settings }) => structurerAvailability(settings))])
    const { run, sources } = loaded
    const stages = stagesOf(loaded)
    const sessions = sessionRows(sources)
    if (run && usable(sessions)) await markUsable(run).catch(() => undefined)
    return {
        campaignId: master.campaignId,
        canEdit: master.status === "active",
        ai: { available: ai.available, reason: ai.available ? null : STRUCTURE_FAILURES.unavailable },
        needsStory: needsStory(loaded),
        stages,
        sessions,
        chapters: sources.chaptersInPlan,
        ...readiness(sessions),
        next: nextOneShotAction(stages, sessions, run, { resumable: sources.sessions.some((row) => row.resume.length > 0), untried: sources.sessions.some((row) => row.todo) }),
        run: run && (await runDto(run, loaded.ready)),
    }
}

/** O previsto da próxima etapa que gasta. O resto depende do que ela disser, e aparece assim, nunca como zero. */
export async function estimateOneShot(master: Master, { level, story }: OneShotScope): Promise<OneShotEstimateDto> {
    await requireOneShot(master)
    const loaded = await loadOneShot(master)
    const { sources, structure } = loaded
    const kept = needsStory(loaded) ? story : null
    const current = currentStage(oneShotStages(sources, { level, ...readingOf(kept ? { story: kept, unread: false } : null, structure) }))
    if (!current) return { step: null, usd: null, partial: false, later: [] }
    const { step } = current
    const later = laterSteps(step)
    if (step === "materials") {
        const docs = await materials().find({ campaignId: master.campaignId, _id: { $in: kept?.materials ?? [] } }, { projection: { current: 1 } }).toArray()
        const files = docs.length ? await versions().find({ campaignId: master.campaignId, $or: docs.map((doc) => ({ material: doc._id, version: doc.current })) }, { projection: { _id: 1 } }).toArray() : []
        const { usd } = await estimateReading(master, files.map((doc) => doc._id))
        return { step, usd, partial: usd === null, later }
    }
    if (step === "resources") {
        const rows = await Promise.all(sources.sessions.filter((row) => !row.lived && row.blocks).map((row) => estimateReady(master, row.id, { level, scenes: null, coordinated: true })))
        return { step, usd: rows.reduce((sum, row) => sum + row.usd, 0), partial: rows.some((row) => row.partial), later }
    }
    const request = await requestOf(master, loaded, step, () => true, kept)
    const usd = request ? await request.estimate() : null
    return { step, usd, partial: usd === null && request !== null, later }
}
