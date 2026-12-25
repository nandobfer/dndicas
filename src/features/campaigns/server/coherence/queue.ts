import { DomainError } from "@/lib/api/route"
import { coherenceRuns, simulations, type CoherenceRunDoc } from "../../models/coherence"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, runsCancelled } from "../preparation-telemetry"
import { operationOf } from "./job"
import { auditCoherence, notifyCoherence } from "./realtime"
import { loadCoherence } from "./source"
import { wakeCoherence } from "./wake"

/** Quando a IA lê (DND-143): só a pedido do mestre, e nunca por uma mudança na campanha. */
export const coherenceConflict = () => new DomainError(409, "Isto mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")

const fresh = (campaignId: string, ownerId: string, now: number): CoherenceRunDoc => ({ _id: campaignId, instance: instance(), ownerId, state: "idle", revision: 0, generation: 0, round: 0, simulation: null, left: 0, progress: { stage: "scene", done: 0, total: 1 }, attempts: 0, next: now, startedAt: now, updatedAt: now })

/** Repetir o pedido, ou clicar com a leitura em andamento, não abre outra. */
export async function analyze(master: Master, revision: number, operation: string, simulation: boolean) {
    const { campaignId, userId } = master
    if (!simulation && (await coherenceRuns().findOne({ _id: campaignId, operation }, { projection: { _id: 1 } }))) return
    if (!simulation && !(await loadCoherence(campaignId)).unread.length) throw new DomainError(409, "A IA já leu tudo o que está preparado. Não há nada novo para ela conferir.", "NOTHING_TO_READ")
    const started = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const now = Date.now()
        await coherenceRuns().updateOne({ _id: campaignId }, { $setOnInsert: fresh(campaignId, viewer.ownerId, now) }, { upsert: true, session })
        const run = (await coherenceRuns().findOne({ _id: campaignId }, { session }))!
        if (run.operation === operation) return false
        const open = simulation ? await simulations().findOne({ _id: campaignId }, { session, projection: { revision: 1 } }) : null
        if (simulation && !open) throw new DomainError(409, "A simulação já foi encerrada.", "SIMULATION_GONE")
        const saved = await coherenceRuns().updateOne(
            { _id: campaignId, revision, state: { $ne: "running" } },
            {
                $set: { state: "running", ownerId: viewer.ownerId, instance: instance(), operation, simulation: open && { revision: open.revision }, left: 0, progress: { stage: simulation ? "simulation" : "scene", done: 0, total: 1 }, attempts: 0, next: now, startedAt: now, updatedAt: now },
                $inc: { revision: 1, generation: 1, round: 1 },
                $unset: { claim: 1, until: 1, failure: 1, finishedAt: 1 },
            },
            { session },
        )
        if (!saved.matchedCount) throw coherenceConflict()
        return true
    })
    if (!started) return
    countRequest(simulation ? "simulation.run" : "coherence.run")
    await auditCoherence(userId, campaignId, { action: simulation ? "analisar-simulacao" : "ler-com-ia" })
    await notifyCoherence(campaignId, userId)
    wakeCoherence()
}

/** O que já foi lido fica; o que estava no caminho não é gravado. */
export async function stop(master: Master) {
    const { campaignId, userId } = master
    const saved = await coherenceRuns().findOneAndUpdate({ _id: campaignId, state: "running" }, { $set: { state: "idle", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { projection: { simulation: 1 } })
    if (!saved) return
    runsCancelled(operationOf(saved))
    await auditCoherence(userId, campaignId, { action: "parar-leitura" })
    await notifyCoherence(campaignId, userId)
}
