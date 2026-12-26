import { Schema, model, models, type Model } from "mongoose"
import type { KnowledgeAction, KnowledgeKind, KnowledgeShown, KnowledgeStance, KnowledgeTruth } from "../journal/knowledge"

/** Uma descoberta: quem recebeu (`party` ou o vínculo do jogador), como, em que sessão e quem descobriu. */
export interface KnowledgeGrant {
    to: string
    how: string
    /** Partida, gravação ou análise; resolvida na leitura. */
    session: string | null
    by: string[]
    at: Date
    /** Só do mestre: outras descobertas desta pessoa, registradas à parte. Ela lê a principal. */
    also?: Omit<KnowledgeGrant, "to" | "also">[]
}
export interface KnowledgeHistory {
    at: Date
    /** Conta de quem mudou. */
    by: string
    action: KnowledgeAction
    /** Texto anterior, quando mudou. */
    text?: string
    added: string[]
    removed: string[]
    operation?: string
}

/** Informação sobre uma entrada do Diário (DND-142). A leitura do jogador passa sempre por `knowledgeFor`. */
export interface JournalKnowledgeDoc {
    _id: import("mongoose").Types.ObjectId
    campaignId: string
    entryId: string
    kind: KnowledgeKind
    text: string
    /** `name`: o nome da outra entrada como o mestre aprovou ao revelar. */
    identity: { alias?: string; entryId?: string; name?: string } | null
    shown: KnowledgeShown
    believerId: string | null
    /** Só do mestre. */
    truth: KnowledgeTruth
    /** Só do mestre. */
    npcs: { entryId: string; stance: KnowledgeStance; note: string }[]
    grants: KnowledgeGrant[]
    /** Só do mestre, da mais antiga à mais nova. */
    history: KnowledgeHistory[]
    /** Texto e nome revelado sem acentos, para a busca. */
    search: string
    revision: number
    createdBy: string
    updatedBy: string
    operation: string
    /** Só do mestre: a pista do roteiro que o grupo descobriu, quando veio do Escudo (DND-178). */
    clue?: string
    deletedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const knowledge = new Schema<JournalKnowledgeDoc>(
    {
        campaignId: { type: String, required: true },
        entryId: { type: String, required: true },
        kind: { type: String, required: true },
        text: { type: String, default: "" },
        identity: { type: new Schema({ alias: String, entryId: String, name: String }, { _id: false }), default: null },
        shown: { type: String, required: true },
        believerId: { type: String, default: null },
        truth: { type: String, required: true },
        npcs: { type: [{ _id: false, entryId: String, stance: String, note: String }], default: [] },
        grants: { type: [{ _id: false, to: String, how: String, session: String, by: [String], at: Date, also: { type: [{ _id: false, how: String, session: String, by: [String], at: Date }], default: undefined } }], default: [] },
        history: { type: [{ _id: false, at: Date, by: String, action: String, text: String, added: [String], removed: [String], operation: String }], default: [] },
        search: { type: String, default: "" },
        revision: { type: Number, default: 1 },
        createdBy: { type: String, required: true },
        updatedBy: { type: String, required: true },
        operation: { type: String, required: true },
        clue: { type: String, default: undefined },
        deletedAt: { type: Date, default: null },
    },
    { timestamps: true, collection: "campaign_journal_knowledge", minimize: false },
)
knowledge.index({ campaignId: 1, entryId: 1, deletedAt: 1 })
knowledge.index({ campaignId: 1, "grants.to": 1, deletedAt: 1 })
knowledge.index({ campaignId: 1, "npcs.entryId": 1 })
knowledge.index({ campaignId: 1, createdBy: 1, operation: 1 }, { unique: true })
knowledge.index({ campaignId: 1, clue: 1 }, { sparse: true })

export const JournalKnowledge = (models.CampaignJournalKnowledge as Model<JournalKnowledgeDoc>) || model<JournalKnowledgeDoc>("CampaignJournalKnowledge", knowledge)
