import {
    MATERIAL_STAGES,
    PREPARATION_AI_ORIGINS,
    PREPARATION_BROWSER_OPERATIONS,
    PREPARATION_DECISIONS,
    PREPARATION_FIT_AREAS,
    PREPARATION_ITEMS,
    PREPARATION_REQUESTS,
    PREPARATION_RESUMES,
    PREPARATION_ROUTE_ISSUES,
    PREPARATION_ROUTES,
    PREPARATION_RUNS,
    PREPARATION_SERVER_OPERATIONS,
    PREPARATION_SUGGESTIONS,
    PREPARATION_TIMING_OUTCOMES,
    type PreparationArea,
    type PreparationOperation,
    type PreparationRun,
} from "@/features/campaigns/preparation-telemetry-catalog"
import { claimed, countClassified, countFit, countItems, countMaterial, countOneShotCost, countOneShotPause, countPreparation, countPreparationAi, countRequest, countResume, countReusedAnswer, countRouteChoice, countRouteIssues, countSuggestions, countTimingOutcome, materialEnded, observeCycle, observeOneShot, runEnded, runStarted, seedPreparationSeries } from "@/features/campaigns/server/preparation-telemetry"
import { ONE_SHOT_STEPS } from "@/features/campaigns/oneshot/constants"
import { FITS } from "@/features/campaigns/format/budget"
import { MATERIAL_KINDS } from "@/features/campaigns/materials/constants"
import type { Metered } from "@/features/campaigns/preparation-telemetry-catalog"

export type Claimed = { claim?: string; round?: number; metered?: Metered }

export const operations = Object.keys(PREPARATION_SERVER_OPERATIONS) as PreparationOperation[]
export const runs = Object.keys(PREPARATION_RUNS) as PreparationRun[]
export const browserOperations = PREPARATION_BROWSER_OPERATIONS.map(({ name }) => name)

/** Tudo o que a Preparação consegue publicar pelo servidor, de uma vez. As operações do navegador já saem em zero com o catálogo. */
export function publishPreparation() {
    seedPreparationSeries()
    for (const operation of operations) for (const result of PREPARATION_SERVER_OPERATIONS[operation]) countPreparation(operation, result, 0.2)
    for (const operation of runs) {
        const doc = claimed<Claimed, object>({ claim: "morto", round: 1 }, {})!
        void runStarted(operation, doc, { round: 1, since: Date.now() - 1000 }, async () => undefined)
        for (const code of ["provider", "timeout", "limit", "invalid", "access", "internal"]) runEnded(operation, doc, "error", code)
    }
    for (const operation of runs) {
        for (const scope of PREPARATION_REQUESTS[operation]) countRequest(operation, 1, scope)
        for (const cause of PREPARATION_RESUMES) countResume(operation, cause)
    }
    for (const [area, kinds] of Object.entries(PREPARATION_ITEMS)) for (const kind of kinds) countItems(area as PreparationArea, kind as never, 1)
    for (const area of PREPARATION_SUGGESTIONS) for (const decision of PREPARATION_DECISIONS) countSuggestions(area, decision)
    for (const area of PREPARATION_FIT_AREAS) for (const fit of FITS) countFit(area, fit)
    for (const path of PREPARATION_ROUTES) countRouteChoice(path)
    countRouteIssues(PREPARATION_ROUTE_ISSUES.map((kind) => ({ kind })))
    for (const outcome of PREPARATION_TIMING_OUTCOMES) countTimingOutcome(outcome)
    for (const kind of MATERIAL_KINDS) for (const bytes of [1, 5e6, 3e7, 1e8]) countMaterial(kind, bytes)
    for (const kind of MATERIAL_KINDS) {
        for (const result of ["ok", "partial"] as const) materialEnded(kind, {}, result)
        for (const code of ["provider", "size"]) materialEnded(kind, {}, "error", code)
        for (const result of MATERIAL_STAGES.classification) countClassified(kind, result)
    }
    for (const origin of Object.keys(PREPARATION_AI_ORIGINS)) {
        countPreparationAi(origin, { charged: 0.1, estimated: 0.2, input: 10, output: 5 })
        countPreparationAi(origin, {})
        countReusedAnswer(origin)
    }
    observeCycle(Date.now() - 1000)
    for (const step of ONE_SHOT_STEPS) countOneShotPause(step)
    countOneShotCost({ charged: 0.1, estimated: 0.2, unknown: 1 })
    observeOneShot(Date.now() - 1000)
}
