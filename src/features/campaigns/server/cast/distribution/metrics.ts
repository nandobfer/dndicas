import { APP_VERSION } from "@/lib/config/version"
import { logger } from "@/lib/logger"
import { environmentLabel } from "@/lib/observability/environment"
import type { AnalysisFailure } from "../../../cast/distribution/constants"
import type { Outcome } from "../../../cast/distribution/types"
import { distributions, type AnalysisResult } from "../../../models/cast-distribution"
import { preparationFailure } from "../../../preparation-telemetry-catalog"
import { runEnded, runsCancelled } from "../../preparation-telemetry"
import { paidRows } from "../../structure/costs"
import { PLACEMENT_ORIGIN } from "./ai"

/** Um registro por lote (DND-157): só contagens, tempo e custo. Ids, nomes, textos, mapas, posições e pedidos à IA nunca entram. */

interface Lot {
    ms: number
    scenes: number
    changes: number
}
const PENDING = new Set(["review", "waiting-sheet", "waiting-map"])

/** Uma falha ao medir nunca muda o resultado de quem mede. */
async function emit(operation: "elenco/distribuir" | "elenco/posicionar", message: string, fields: () => object | null | Promise<object | null>) {
    try {
        const row = await fields()
        if (row) logger.info({ module: "campaign-distribution", operation, environment: environmentLabel(), version: APP_VERSION, ...row }, message)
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
const FREE = new Set<AnalysisFailure | null>(["unavailable", "access", "size", "estimate", "stopped"])
/** Todas as cenas de uma confirmação, num registro só. Custo sem registro ou sem preço conta em `unknownCost` e nunca vira zero. `take`: tira o pedido da lista, só depois de tudo calculado. */
const measurePlacement = (campaignId: string, sessionId: string, results: readonly AnalysisResult[], take: () => Promise<boolean>) =>
    emit("elenco/posicionar", "Elenco posicionado com IA.", async () => {
        const paid = (await paidRows(PLACEMENT_ORIGIN, campaignId).catch(() => [])).filter((row) => row._id.owner === sessionId)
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
        if (!(await take())) return null
        return { ms: results.reduce((sum, row) => sum + row.ms, 0), scenes: results.length, changes: results.reduce((sum, row) => sum + row.changes, 0), eligible, resolved: eligible - total(pending), pending, failures, reused: results.filter((row) => row.reused).length, usd, unknownCost }
    })

/** O pedido inteiro num resultado só. `stopped`: quem encerrou foi o mestre, mesmo o que já tinha sido enviado. */
function countPlacement(results: readonly AnalysisResult[], stopped: boolean) {
    const failures = results.flatMap(({ failure }) => failure ?? [])
    if (failures.includes("stopped") || (stopped && failures.includes("interrupted"))) return runsCancelled("placement.run")
    const doc = { metered: { round: "", at: Date.now() - results.reduce((sum, row) => sum + row.ms, 0) } }
    const broken = failures.find((failure) => !preparationFailure(failure).refused)
    if (failures.length === results.length && failures.length) return runEnded("placement.run", doc, "error", broken ?? failures[0])
    // Uma cena que mudou ou não cabe não é defeito: as outras valem.
    runEnded("placement.run", doc, broken ? "partial" : "ok", broken)
}

/** Um resumo por pedido, quando a última cena dele termina, mesmo que outra passada a tenha terminado. Só emite quem o tira da lista. */
export async function measureLots(sessionId: string, stopped = false) {
    try {
        const doc = await distributions().findOne({ _id: sessionId }, { projection: { campaignId: 1, lots: 1 } })
        for (const { id, scenes, results } of doc?.lots ?? []) {
            if (results.length < scenes) continue
            await measurePlacement(doc!.campaignId, sessionId, results, async () => {
                const taken = (await distributions().updateOne({ _id: sessionId, "lots.id": id }, { $pull: { lots: { id } } })).modifiedCount > 0
                if (taken) countPlacement(results, stopped)
                return taken
            })
        }
    } catch {
        // Sem banco agora: o pedido continua na lista para a próxima passada ou para a retomada.
    }
}
