import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { DIVERGENCE_LIMITS as L } from "../../divergence/constants"
import { divergenceRuns, type DivergenceRunDoc } from "../../models/divergences"
import { historyItems } from "../../models/history"
import { items } from "../../models/session-analysis"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest } from "../preparation-telemetry"
import { auditDivergences, notifyDivergences } from "./realtime"
import { wakeDivergences } from "./wake"

/** Quando a IA lê a história (DND-133): a pedido do mestre ou depois que os fatos param de mudar. */
export const divergenceConflict = () => new DomainError(409, "Isto mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")

const fresh = (campaignId: string, ownerId: string, now: number): DivergenceRunDoc => ({
    _id: campaignId, instance: instance(), ownerId, auto: true, state: "idle", revision: 0, generation: 0, round: 0,
    progress: { stage: "match", done: 0, total: 1 }, attempts: 0, next: now, startedAt: now, updatedAt: now,
})
async function ensureRun(campaignId: string, ownerId: string, session?: ClientSession) {
    await divergenceRuns().updateOne({ _id: campaignId }, { $setOnInsert: fresh(campaignId, ownerId, Date.now()) }, { upsert: true, session })
}
const start = (ownerId: string, state: "waiting" | "running", next: number) => ({
    $set: { state, ownerId, instance: instance(), next, attempts: 0, startedAt: Date.now(), updatedAt: Date.now(), progress: { stage: "match" as const, done: 0, total: 1 } },
    $inc: { revision: 1, generation: 1, round: 1 },
    $unset: { claim: 1 as const, until: 1 as const, failure: 1 as const },
})

/** O mestre pediu. Repetir o clique com a análise em andamento não abre outra. */
export async function analyze(master: Master, revision: number) {
    const { campaignId, userId } = master
    await ownerTransaction(campaignId, userId, async (viewer, session) => {
        await ensureRun(campaignId, viewer.ownerId, session)
        const saved = await divergenceRuns().updateOne({ _id: campaignId, revision, state: { $ne: "running" } }, start(viewer.ownerId, "running", Date.now()), { session })
        if (!saved.matchedCount) throw divergenceConflict()
        return null
    })
    countRequest("divergence.run")
    await auditDivergences(userId, campaignId, { action: "analisar" })
    await notifyDivergences(campaignId, userId)
    wakeDivergences()
}

/** Desligar também tira da espera o que ainda não começou. */
export async function setAuto(master: Master, revision: number, auto: boolean) {
    const { campaignId, userId } = master
    await ownerTransaction(campaignId, userId, async (viewer, session) => {
        await ensureRun(campaignId, viewer.ownerId, session)
        const run = await divergenceRuns().findOne({ _id: campaignId }, { session })
        if (run!.revision !== revision) throw divergenceConflict()
        await divergenceRuns().updateOne({ _id: campaignId }, { $set: { auto, updatedAt: Date.now(), ...(!auto && run!.state === "waiting" ? { state: "idle" as const } : {}) }, $inc: { revision: 1 } }, { session })
        return null
    })
    await auditDivergences(userId, campaignId, { action: auto ? "ligar-automatica" : "desligar-automatica" })
    await notifyDivergences(campaignId, userId)
}

/**
 * Os fatos confirmados mudaram: espera eles pararem de mudar e lê uma vez só. Uma leitura em andamento recomeça, e o que ela já pagou é
 * aproveitado. Nunca impede a revisão que a chamou: se falhar aqui, a tela mostra que há fatos sem leitura.
 */
export async function divergenceFactsChanged(campaignId: string, ownerId: string) {
    try {
        await ensureRun(campaignId, ownerId)
        const next = Date.now() + L.quietMs
        // A que já corria foi pedida ou já tinha o que ler: continua valendo, com os fatos de agora.
        const restarted = await divergenceRuns().updateOne({ _id: campaignId, auto: true, state: "running" }, start(ownerId, "running", next))
        const queued = restarted.matchedCount || (await divergenceRuns().updateOne({ _id: campaignId, auto: true, state: { $ne: "running" } }, start(ownerId, "waiting", next))).matchedCount
        if (queued) wakeDivergences(L.quietMs)
        await notifyDivergences(campaignId, ownerId)
    } catch {
        logger.warn({ campaignId }, "Análise de divergências não agendada.")
    }
}

/** O mestre excluiu uma entrada do diário ou mudou se ela já aconteceu: só interessa se uma revisão, ou o histórico importado (DND-145), a usa para contar um fato. */
export async function divergenceEntryChanged(campaignId: string, ownerId: string, entryId: string) {
    const used = await Promise.all([items().findOne({ campaignId, "applied.entryId": entryId }, { projection: { _id: 1 } }), historyItems().findOne({ campaignId, kind: "event", "applied.entry.id": entryId }, { projection: { _id: 1 } })]).catch(() => [])
    if (used.some(Boolean)) await divergenceFactsChanged(campaignId, ownerId)
}
