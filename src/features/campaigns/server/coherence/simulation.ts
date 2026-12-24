import { DomainError } from "@/lib/api/route"
import { hypothesisProblem } from "../../coherence/hypothesis"
import type { SimulationInput } from "../../coherence/schema"
import { simulations } from "../../models/coherence"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { coherenceConflict } from "./queue"
import { auditCoherence, notifyCoherence } from "./realtime"
import { loadCoherence } from "./source"

/** A hipótese aberta (DND-143): vive só nesta coleção, que nenhuma outra parte da preparação lê. Sair a apaga. */
export async function openSimulation(master: Master, revision: number, { hypothesis, context }: SimulationInput) {
    const { campaignId, userId } = master
    const problem = hypothesisProblem((await loadCoherence(campaignId)).base, hypothesis)
    if (problem) throw new DomainError(409, problem, "HYPOTHESIS_INVALID")
    await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const now = await simulations().findOne({ _id: campaignId }, { session })
        if (now && now.context === context && JSON.stringify(now.hypothesis) === JSON.stringify(hypothesis)) return
        if ((now?.revision ?? 0) !== revision) throw coherenceConflict()
        // A revisão segue o relógio: uma hipótese nova nunca repete a de uma que já foi apagada.
        await simulations().replaceOne({ _id: campaignId }, { ownerId: viewer.ownerId, hypothesis, context, revision: Math.max(Date.now(), revision + 1), reading: null, updatedAt: Date.now() }, { upsert: true, session })
    })
    await auditCoherence(userId, campaignId, { action: "simular", tipo: hypothesis.type })
    await notifyCoherence(campaignId, userId)
}

/** Só a hipótese que a tela mostrava: outra janela pode ter aberto uma nova. */
export async function closeSimulation(master: Master, revision: number) {
    const { campaignId, userId } = master
    if (!(await simulations().deleteOne({ _id: campaignId, revision })).deletedCount) {
        if (await simulations().findOne({ _id: campaignId }, { projection: { _id: 1 } })) throw coherenceConflict()
        return
    }
    await auditCoherence(userId, campaignId, { action: "encerrar-simulacao" })
    await notifyCoherence(campaignId, userId)
}
