import type { ClientSession } from "mongoose"
import { conclusions } from "../../models/conclusion"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, countResume, runsCancelled } from "../preparation-telemetry"
import { touchConclusion } from "./commands"
import { auditConclusion, notifyConclusion } from "./realtime"
import { wakeConclusion } from "./wake"

/** Quando a IA sugere (DND-173): só a pedido do mestre. Clicar com as sugestões em andamento, ou repetir o pedido, não abre outra rodada. */
export async function proposeConclusion(master: Master, operation: string) {
    const { campaignId, userId } = master
    const started = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await touchConclusion(campaignId, session)
        if (doc.operation === operation || doc.state === "running") return null
        // Continuar o que falhou não é uma rodada nova: nada do que já foi respondido é pago de novo.
        const again = doc.state === "failed"
        const now = Date.now()
        await conclusions().updateOne(
            { _id: campaignId },
            {
                $set: { state: "running", ownerId: viewer.ownerId, instance: instance(), operation, left: 0, progress: { stage: "read", done: 0, total: 1 }, attempts: 0, next: now, startedAt: now, updatedAt: now },
                $inc: { generation: 1, ...(again ? {} : { round: 1 }) },
                $unset: { claim: 1, until: 1, failure: 1, finishedAt: 1 },
            },
            { session },
        )
        return { again }
    })
    if (!started) return
    if (started.again) countResume("story.propose", "master")
    else countRequest("story.propose")
    await auditConclusion(userId, campaignId, { action: "sugerir-com-ia" })
    await notifyConclusion(campaignId, userId)
    wakeConclusion()
}

/**
 * Encerra a rodada em andamento: os textos já escritos ficam, e o que estava no caminho não é gravado. Arquivar chama daqui, na própria
 * transação: as duas gravações disputam este registro, e as sugestões nunca entram numa campanha já arquivada.
 */
export async function interruptConclusion(campaignId: string, session?: ClientSession): Promise<boolean> {
    const saved = await conclusions().updateOne({ _id: campaignId, state: "running" }, { $set: { state: "idle", updatedAt: Date.now() }, $inc: { generation: 1 }, $unset: { claim: 1, until: 1 } }, { session })
    return saved.matchedCount > 0
}
/** A rodada interrompida pelo arquivamento, depois de confirmada. */
export async function conclusionArchived(campaignId: string, userId: string) {
    runsCancelled("story.propose")
    await notifyConclusion(campaignId, userId)
}
export async function stopConclusion({ campaignId, userId }: Master) {
    if (!(await interruptConclusion(campaignId))) return
    runsCancelled("story.propose")
    await auditConclusion(userId, campaignId, { action: "parar-sugestoes" })
    await notifyConclusion(campaignId, userId)
}
