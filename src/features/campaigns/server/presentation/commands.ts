import { DomainError } from "@/lib/api/route"
import { presentations } from "../../models/presentation"
import type { PresentationDraft } from "../../presentation/schema"
import { presentationOf, sameDraft, samePresentation } from "../../presentation/view"
import type { Master } from "../materials/access"
import { measurePreparation } from "../preparation-telemetry"
import { forecastOf, freshPresentation, presentationConflict, raced, withCampaign } from "./access"
import { requireConfirmed, requirePublicText } from "./privacy"
import { auditPresentation, notifyPresentation } from "./realtime"

/** Rascunho e publicação da apresentação (DND-171). Salvar nunca publica, e publicar copia o que o mestre está vendo. */

/** Devolve a revisão deste salvamento. Outra janela pode gravar logo em seguida: reler o rascunho traria a revisão dela. */
export async function savePresentation(master: Master, revision: number, draft: PresentationDraft): Promise<number> {
    const { campaignId, userId } = master
    const saved = await withCampaign(master, async (_, session) => {
        const doc = await presentations().findOne({ _id: campaignId }, { session })
        if (!doc) {
            if (revision !== 0) throw presentationConflict()
            const first = freshPresentation(campaignId, userId, draft)
            await presentations().insertOne(first, { session })
            return { revision: first.revision, changed: true }
        }
        // A IA preencheu enquanto o mestre digitava sobre a revisão anterior: vale o que ele escreveu.
        if (doc.revision !== revision && doc.filled !== revision) throw presentationConflict()
        if (sameDraft(doc.draft, draft)) return { revision: doc.revision, changed: false }
        await presentations().updateOne({ _id: campaignId }, { $set: { draft, failure: null, updatedAt: Date.now() }, $inc: { revision: 1 }, $unset: { filled: 1 } }, { session })
        return { revision: doc.revision + 1, changed: true }
    }).catch(raced)
    if (!saved.changed) return saved.revision
    await auditPresentation(userId, campaignId, { action: "salvar", chars: draft.synopsis.length })
    await notifyPresentation(campaignId, userId, "owner")
    return saved.revision
}

/** `confirmed`: a marca dos nomes ocultos que o mestre leu e aceitou mostrar. */
export async function publishPresentation(master: Master, revision: number, confirmed: string | null) {
    const { campaignId, userId } = master
    const publish = () =>
        withCampaign(master, async (campaign, session) => {
            const doc = await presentations().findOne({ _id: campaignId }, { session })
            if (!doc || doc.revision !== revision) throw presentationConflict()
            const next = presentationOf(doc.draft, forecastOf(campaign))
            if (!next.synopsis) throw new DomainError(400, "Escreva a sinopse antes de publicar.", "SYNOPSIS_REQUIRED")
            requirePublicText(next)
            if (doc.published && samePresentation(doc.published, next) && sameDraft(doc.published, doc.draft)) return null
            await requireConfirmed(campaignId, next, confirmed, session)
            await presentations().updateOne({ _id: campaignId }, { $set: { published: { ...next, show: doc.draft.show, at: Date.now() }, updatedAt: Date.now() } }, { session })
            return next
        })
    const next = await measurePreparation("presentation.publish", publish, { skip: (value) => !value })
    if (!next) return
    await auditPresentation(userId, campaignId, { action: "publicar", chars: next.synopsis.length })
    await notifyPresentation(campaignId, userId, "all")
}

/** O convite e o lobby voltam a ficar sem apresentação. O rascunho continua com o mestre. */
export async function withdrawPresentation(master: Master) {
    const { campaignId, userId } = master
    const changed = await withCampaign(master, async (_, session) => (await presentations().updateOne({ _id: campaignId, published: { $ne: null } }, { $set: { published: null, updatedAt: Date.now() } }, { session })).modifiedCount > 0)
    if (!changed) return
    await auditPresentation(userId, campaignId, { action: "retirar" })
    await notifyPresentation(campaignId, userId, "all")
}
