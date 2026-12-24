import { DomainError } from "@/lib/api/route"
import { findingsIn } from "../../coherence/check"
import type { DecisionInput } from "../../coherence/schema"
import { coherenceChecks, coherenceDecisions } from "../../models/coherence"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { coherenceConflict } from "./queue"
import { auditCoherence, notifyCoherence } from "./realtime"
import { loadCoherence } from "./source"

/** As decisões do mestre sobre os achados (DND-143). Elas nunca mudam a preparação. */
export const findingGone = () => new DomainError(409, "Este achado mudou ou já foi resolvido. Confira como está agora.", "FINDING_GONE")

/** Guarda o que há agora, para dizer depois o que surgiu e o que se resolveu. */
export async function check(master: Master) {
    const { campaignId, userId } = master
    const { context } = await loadCoherence(campaignId)
    const findings = findingsIn(context).map(({ key, title }) => ({ key, title }))
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const last = await coherenceChecks().findOne({ _id: campaignId }, { session })
        await coherenceChecks().replaceOne({ _id: campaignId }, { at: Date.now(), findings, before: last?.findings ?? null }, { upsert: true, session })
    })
    await auditCoherence(userId, campaignId, { action: "verificar", achados: findings.length })
    await notifyCoherence(campaignId, userId)
}

export async function decide(master: Master, input: DecisionInput) {
    const { campaignId, userId } = master
    const _id = `${campaignId}:${input.key}`
    const finding = input.ignore ? findingsIn((await loadCoherence(campaignId)).context).find((row) => row.key === input.key) : null
    if (input.ignore && finding?.stamp !== input.stamp) throw findingGone()
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const now = await coherenceDecisions().findOne({ _id }, { session })
        // O mesmo pedido de novo: já está como o mestre quer.
        if (input.ignore ? now?.stamp === input.stamp && now.reason === input.reason : !now) return
        if ((now?.revision ?? 0) !== input.revision) throw coherenceConflict()
        if (!input.ignore) return void (await coherenceDecisions().deleteOne({ _id }, { session }))
        await coherenceDecisions().replaceOne({ _id }, { campaignId, key: input.key, title: finding!.title, stamp: input.stamp, reason: input.reason, revision: input.revision + 1, by: userId, at: Date.now() }, { upsert: true, session })
    })
    await auditCoherence(userId, campaignId, { action: input.ignore ? "ignorar" : "reabrir", achado: input.key })
    await notifyCoherence(campaignId, userId)
}
