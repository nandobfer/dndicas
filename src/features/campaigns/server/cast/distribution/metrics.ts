import { APP_VERSION } from "@/lib/config/version"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import type { AnalysisFailure } from "../../../cast/distribution/constants"
import type { Outcome } from "../../../cast/distribution/types"
import type { DistributionDoc } from "../../../models/cast-distribution"
import { paidRows } from "../../structure/costs"
import { PLACEMENT_ORIGIN } from "./ai"

/** Um registro por lote (DND-157): só contagens, tempo e custo. Ids, nomes, textos, mapas, posições e pedidos à IA nunca entram. */

export interface Tally {
    ms: number
    scenes: number
    changes?: number
    outcomes?: Outcome[]
    people?: number
    failure?: AnalysisFailure | null
    reused?: boolean
    round?: number
    sceneId?: string
}

const environment = () => {
    try {
        return deployment("livekit").label
    } catch {
        return "Desconhecido"
    }
}
const PENDING = new Set(["review", "waiting-sheet", "waiting-map"])

/** Custo registrado desta análise. Nulo: não há registro ou preço, e isso nunca vira zero. */
async function spent({ campaignId, _id }: Pick<DistributionDoc, "campaignId" | "_id">, { round, sceneId }: Tally) {
    const rows = (await paidRows(PLACEMENT_ORIGIN, campaignId).catch(() => [])).filter((row) => row._id.owner === _id && row._id.round === String(round) && row._id.stage === sceneId)
    return rows.length && rows.every((row) => !row.unknown) ? rows.reduce((sum, row) => sum + row.usd, 0) : null
}

export async function measure(operation: "elenco/distribuir" | "elenco/posicionar", doc: Pick<DistributionDoc, "campaignId" | "_id">, tally: Tally) {
    const { ms, scenes, changes = 0, outcomes, people, failure, reused } = tally
    const base = { module: "campaign-distribution", operation, environment: environment(), version: APP_VERSION, ms, scenes, changes }
    if (outcomes) {
        const pending: Record<string, number> = {}
        for (const { situation, reason } of outcomes) if (PENDING.has(situation)) pending[reason ?? situation] = (pending[reason ?? situation] ?? 0) + 1
        const waiting = Object.values(pending).reduce((sum, count) => sum + count, 0)
        const adjusted = outcomes.filter((row) => row.notes.includes("adjusted") || row.reason === "removed").length
        logger.info({ ...base, eligible: outcomes.length, resolved: outcomes.length - waiting, pending, adjusted }, "Elenco distribuído nas cenas.")
        return
    }
    const usd = reused ? 0 : await spent(doc, tally)
    // Recusada antes do envio não tem custo a descobrir.
    const free = failure === "unavailable" || failure === "access" || failure === "size"
    logger.info({ ...base, eligible: people ?? 0, failure: failure ?? null, reused: !!reused, usd: free ? 0 : usd, unknownCost: !free && usd === null ? 1 : 0 }, "Elenco posicionado com IA.")
}
