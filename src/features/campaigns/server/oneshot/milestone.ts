import { logger } from "@/lib/logger"
import { oneShotRuns, type OneShotRunDoc } from "../../models/oneshot"
import { sessionRows, usable } from "../../oneshot/rules"
import type { Master } from "../materials/access"
import { measuring, observeOneShot } from "../preparation-telemetry"
import { loadOneShot } from "./sources"

/** Paradas em que o mestre ainda pode resolver o resto à mão, na Conferência, sem voltar a esta rodada. */
const ENDED: OneShotRunDoc["state"][] = ["done", "failed"]
/** O tempo até a mesa (DND-174) termina quando a Conferência é lida sem pendência, e não quando a rodada acaba. Uma vez por rodada. */
export async function markUsable({ _id, operation, state, startedAt, readyAt }: OneShotRunDoc) {
    if (!ENDED.includes(state) || readyAt || !measuring()) return
    const now = Date.now()
    const saved = await oneShotRuns().updateOne({ _id, operation, state: { $in: ENDED }, readyAt: { $exists: false } }, { $set: { readyAt: now } })
    if (saved.modifiedCount) observeOneShot(startedAt, now)
}

/** Uma sessão acabou de aparecer sem pendência. A coleta nunca segura nem derruba a leitura. */
export async function sessionUsable(master: Master) {
    if (!measuring()) return
    try {
        const waiting = await oneShotRuns().countDocuments({ _id: master.campaignId, state: { $in: ENDED }, readyAt: { $exists: false } })
        if (!waiting) return
        const { run, sources } = await loadOneShot(master)
        if (run && usable(sessionRows(sources))) await markUsable(run)
    } catch (error) {
        logger.warn({ module: "campaign-oneshot", campaignId: master.campaignId, reason: (error as Error)?.name }, "Não foi possível medir a prontidão da one-shot.")
    }
}
