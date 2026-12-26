import { CampaignModel } from "../../models"
import { Pregens } from "../../models/pregens"
import { presentations } from "../../models/presentation"
import { characterOptionsOf } from "../../character-options"
import { PRESENTATION_FAILURES } from "../../presentation/constants"
import { EMPTY_PRESENTATION } from "../../presentation/schema"
import type { InviteCharacters, MasterPresentation, PresentationDto, PublicPresentation } from "../../presentation/types"
import { presentationOf, sameDraft, samePresentation } from "../../presentation/view"
import type { Master } from "../materials/access"
import { forecastOf } from "./access"
import { expirePresentations, suggestionBlocked } from "./suggest"

/** O único leitor de quem não é o mestre: o rascunho e a sugestão nem saem do banco. */
export async function readPublished(campaignId: string): Promise<PublicPresentation | null> {
    const row = await presentations().findOne({ _id: campaignId }, { projection: { published: 1 } })
    if (!row?.published) return null
    const { synopsis, style, format, sessions, minutes, level, players } = row.published
    return { synopsis, style, format, sessions, minutes, level, players }
}

export async function readPresentation(master: Master): Promise<PresentationDto & { master: MasterPresentation }> {
    const { campaignId } = master
    await expirePresentations(campaignId)
    const [doc, campaign, unavailable] = await Promise.all([presentations().findOne({ _id: campaignId }), CampaignModel.findById(campaignId).select("format defaults").lean(), suggestionBlocked(campaignId)])
    const forecast = forecastOf(campaign)
    const draft = doc?.draft ?? { ...EMPTY_PRESENTATION, show: { ...EMPTY_PRESENTATION.show } }
    const live = doc?.published ?? null
    return {
        published: await readPublished(campaignId),
        master: {
            revision: doc?.revision ?? 0,
            canEdit: master.status === "active" && master.kind !== "adventure",
            draft,
            forecast,
            pending: live ? !sameDraft(draft, live) : !!(draft.synopsis || draft.style),
            outdated: !!live && !samePresentation(live, presentationOf(live, forecast)),
            suggestion: doc?.suggestion ? { synopsis: doc.suggestion.synopsis, style: doc.suggestion.style } : null,
            unavailable,
            generation: doc?.job?.operation ?? null,
            failure: doc?.failure ? PRESENTATION_FAILURES[doc.failure] : null,
        },
    }
}

/** Como o convidado poderá ter um personagem, lido na hora. Do banco sai só quantos estão livres. */
export async function invitedCharacters(campaign: { _id: unknown; characterOptions?: Parameters<typeof characterOptionsOf>[0] }): Promise<InviteCharacters> {
    const { create, link, pregens } = characterOptionsOf(campaign.characterOptions)
    return { create, link, pregens: pregens ? await Pregens.countDocuments({ campaignId: String(campaign._id), active: true, available: true, claimedBy: { $exists: false } }) : null }
}
