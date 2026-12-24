import { APP_VERSION } from "@/lib/config/version"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import type { AnalysisFailure } from "../../../cast/distribution/constants"
import type { Outcome } from "../../../cast/distribution/types"
import type { DistributionDoc } from "../../../models/cast-distribution"
import { paidRows } from "../../structure/costs"
import { PLACEMENT_ORIGIN, type AnalysisResult } from "./ai"

/** Um registro por lote (DND-157): só contagens, tempo e custo. Ids, nomes, textos, mapas, posições e pedidos à IA nunca entram. */

interface Lot {
    ms: number
    scenes: number
    changes: number
}
const environment = () => {
    try {
        return deployment("livekit").label
    } catch {
        return "Desconhecido"
    }
}
const PENDING = new Set(["review", "waiting-sheet", "waiting-map"])

/** Uma falha ao medir nunca muda o resultado de quem mede. */
async function emit(operation: "elenco/distribuir" | "elenco/posicionar", message: string, fields: () => object | Promise<object>) {
    try {
        logger.info({ module: "campaign-distribution", operation, environment: environment(), version: APP_VERSION, ...(await fields()) }, message)
    } catch {
        // Sem registro deste lote.
    }
}
const total = (pending: Record<string, number>) => Object.values(pending).reduce((sum, count) => sum + count, 0)

export const measureDistribution = ({ outcomes, ...lot }: Lot & { outcomes: readonly Outcome[] }) =>
    emit("elenco/distribuir", "Elenco distribuído nas cenas.", () => {
        const pending: Record<string, number> = {}
        for (const { situation, reason } of outcomes) if (PENDING.has(situation)) pending[reason ?? situation] = (pending[reason ?? situation] ?? 0) + 1
        return { ...lot, eligible: outcomes.length, resolved: outcomes.length - total(pending), pending, adjusted: outcomes.filter((row) => row.notes.includes("adjusted") || row.reason === "removed").length }
    })

/** Paradas antes do envio: não há custo a descobrir. */
const FREE = new Set<AnalysisFailure | null>(["unavailable", "access", "size", "estimate"])
/** Todas as cenas analisadas na mesma passada, num registro só. Custo sem registro ou sem preço conta em `unknownCost` e nunca vira zero. */
export const measurePlacement = ({ campaignId, _id }: Pick<DistributionDoc, "campaignId" | "_id">, ms: number, results: readonly AnalysisResult[]) =>
    emit("elenco/posicionar", "Elenco posicionado com IA.", async () => {
        const paid = (await paidRows(PLACEMENT_ORIGIN, campaignId).catch(() => [])).filter((row) => row._id.owner === _id)
        const pending: Record<string, number> = {}, failures: Record<string, number> = {}
        let usd = 0, unknownCost = 0
        for (const { sceneId, round, failure, reused, people, missing } of results) {
            const waiting = failure ? people : missing
            if (failure) failures[failure] = (failures[failure] ?? 0) + 1
            if (waiting) pending[failure ?? "unread"] = (pending[failure ?? "unread"] ?? 0) + waiting
            if (reused || !people || FREE.has(failure)) continue
            const rows = paid.filter((row) => row._id.round === String(round) && row._id.stage === sceneId)
            if (!rows.length || rows.some((row) => row.unknown)) unknownCost++
            usd += rows.reduce((sum, row) => sum + row.usd, 0)
        }
        const eligible = results.reduce((sum, row) => sum + row.people, 0)
        return { ms, scenes: results.length, changes: results.reduce((sum, row) => sum + row.changes, 0), eligible, resolved: eligible - total(pending), pending, failures, reused: results.filter((row) => row.reused).length, usd, unknownCost }
    })
