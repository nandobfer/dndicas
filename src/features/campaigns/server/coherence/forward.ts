import { DomainError } from "@/lib/api/route"
import { basisOf, basisStamp } from "../../coherence/basis"
import { findingsIn } from "../../coherence/check"
import { hypothesisProblem } from "../../coherence/hypothesis"
import type { ForwardInput } from "../../coherence/schema"
import { simulate } from "../../coherence/simulate"
import type { Place } from "../../coherence/types"
import { simulations } from "../../models/coherence"
import { reconcileRequests, type ReconcileRequestDoc } from "../../models/reconcile"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { notifyReconcile } from "../reconcile/realtime"
import { openTargets } from "../reconcile/requests"
import { coherenceConflict } from "./queue"
import { auditCoherence, notifyCoherence } from "./realtime"
import { findingGone } from "./review"
import { loadCoherence, type CoherenceSource } from "./source"

/**
 * Leva um ajuste aos Ajustes da preparação (DND-134), o único caminho que muda o plano e os roteiros. Da simulação segue só o texto que o
 * mestre confirmou: a hipótese não vai junto, nem como motivo.
 */
const REQUESTS = 200

async function originOf(campaignId: string, { base, context }: CoherenceSource, { from }: ForwardInput): Promise<Pick<ReconcileRequestDoc, "from" | "finding" | "root" | "title"> & { targets: readonly string[]; places: Place[] }> {
    if (from.type === "finding") {
        const finding = findingsIn(context).find((row) => row.key === from.key)
        if (finding?.stamp !== from.stamp) throw findingGone()
        return { from: "check", finding: finding.key, root: finding.root, title: finding.title, targets: finding.byHand ? [] : finding.targets, places: [...finding.evidence, ...finding.entryIds.map((id) => ({ kind: "entry" as const, id }))] }
    }
    const open = await simulations().findOne({ _id: campaignId, revision: from.revision })
    if (!open || hypothesisProblem(base, open.hypothesis)) throw coherenceConflict()
    const impact = simulate(base, open.hypothesis).impacts.find((row) => row.id === from.id)
    if (impact?.stamp !== from.stamp) throw findingGone()
    return { from: "simulation", finding: null, root: null, title: "Ajuste que você pediu", targets: impact.byHand ? [] : impact.targets, places: impact.basis }
}

export async function forward(master: Master, input: ForwardInput) {
    const { campaignId, userId } = master
    if (await reconcileRequests().findOne({ _id: input.id, campaignId }, { projection: { _id: 1 } })) return
    const source = await loadCoherence(campaignId)
    const { targets, places, ...origin } = await originOf(campaignId, source, input)
    const chosen = [...new Set(input.targets)]
    if (chosen.some((id) => !targets.includes(id))) throw findingGone()
    if (chosen.some((id) => source.base.targets.get(id)?.hold)) throw new DomainError(409, "Um dos itens escolhidos não pode mais ser ajustado. Confira como está agora.", "TARGET_HELD")
    const basis = basisOf(places, chosen)
    const doc: ReconcileRequestDoc = { _id: input.id, campaignId, ...origin, text: input.text, targets: chosen, basis, stamp: basisStamp(source.base, basis), by: userId, at: Date.now() }
    const known = await reconcileRequests().find({ campaignId }).sort({ at: 1 }).toArray()
    if (doc.finding && known.some((row) => row.finding === doc.finding && openTargets(row, source.loaded).some((id) => chosen.includes(id)))) throw new DomainError(409, "Este ajuste já está nos Ajustes da preparação, esperando a sua decisão.", "ALREADY_FORWARDED")
    const old = known.length >= REQUESTS ? known.find((row) => !openTargets(row, source.loaded).length) : null
    if (known.length >= REQUESTS && !old) throw new DomainError(409, "Há muitos ajustes esperando decisão. Resolva alguns antes de pedir outros.", "REQUESTS_LIMIT")
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        if (await reconcileRequests().findOne({ _id: doc._id }, { session, projection: { _id: 1 } })) return
        if (input.from.type === "impact" && !(await simulations().findOne({ _id: campaignId, revision: input.from.revision }, { session, projection: { _id: 1 } }))) throw coherenceConflict()
        if (old) await reconcileRequests().deleteOne({ _id: old._id }, { session })
        await reconcileRequests().insertOne(doc, { session })
    })
    await auditCoherence(userId, campaignId, { action: "encaminhar", pedido: doc._id, origem: doc.from, itens: chosen.length })
    await notifyCoherence(campaignId, userId)
    await notifyReconcile(campaignId, userId)
}
