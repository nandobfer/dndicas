import { Schema, model, models, type Model } from "mongoose"
import type { Contribution } from "../analysis/contribution"
import type { JournalEntryKind } from "../journal/constants"
import type { JournalEntryContent, JournalPublication } from "./journal"

/**
 * Como a entrada estava ao fim de cada sessão (DND-132). Guarda o texto do mestre, a cópia limpa dos jogadores e quem a via naquele
 * momento. Só as sessões revisadas daqui em diante têm época: nada é reconstruído.
 */
export interface MomentLayer {
    kind: JournalEntryKind
    happened: boolean
    draft: JournalEntryContent
    /** O que cada item da revisão acrescentou a este texto, com o início da sessão dele. */
    made: Record<string, { at: number; made: Contribution }>
}
export interface JournalMomentDoc {
    campaignId: string
    entryId: string
    /** Id da análise da partida. */
    session: string
    startedAt: number
    now: MomentLayer
    /** Antes do primeiro item desta sessão. `null`: a entrada nasceu nela. É de onde parte a época de uma sessão mais antiga revisada depois. */
    before: (MomentLayer & { readers: string[] }) | null
    publication: JournalPublication | null
    /** Participantes que viam a entrada naquele momento. */
    readers: string[]
    /** Os jogadores não veem mais esta época: algo que ela mostra foi restringido depois. */
    closed: boolean
    /** O texto do mestre tinha alterações que os jogadores ainda não liam. */
    dirty: boolean
}

const moment = new Schema<JournalMomentDoc>(
    {
        campaignId: { type: String, required: true },
        entryId: { type: String, required: true },
        session: { type: String, required: true },
        startedAt: { type: Number, required: true },
        now: { type: Schema.Types.Mixed, required: true },
        before: { type: Schema.Types.Mixed, default: null },
        publication: { type: Schema.Types.Mixed, default: null },
        readers: { type: [String], default: [] },
        closed: { type: Boolean, default: false },
        dirty: { type: Boolean, default: false },
    },
    { timestamps: true, collection: "campaign_journal_moments", minimize: false },
)
moment.index({ campaignId: 1, entryId: 1, session: 1 }, { unique: true })
moment.index({ campaignId: 1, entryId: 1, startedAt: 1 })
moment.index({ campaignId: 1, readers: 1 })

export const JournalMoments = (models.CampaignJournalMoment as Model<JournalMomentDoc>) || model<JournalMomentDoc>("CampaignJournalMoment", moment)
