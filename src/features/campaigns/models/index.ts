import { Schema, model, models, type Model, type InferSchemaType } from "mongoose"

import { CAMPAIGN_KINDS } from '../adventures/constants'
import { CAMPAIGN_FORMATS } from '../format/constants'
import { tableSchema } from './scenes'
const campaign = new Schema(
    {
        name: { type: String, required: true },
        description: { type: String, default: "" },
        system: { type: String, enum: ["dnd"] as const, default: "dnd", immutable: true },
        ownerId: { type: String, required: true, immutable: true },
        /** `adventure` guarda só a preparação e nunca vai à mesa (DND-146). Ausente nas de antes: são campanhas. */
        kind: { type: String, enum: CAMPAIGN_KINDS, immutable: true },
        /** Campanha longa ou one-shot (DND-167). Ausente nas de antes: são campanhas. */
        format: { type: String, enum: CAMPAIGN_FORMATS },
        /** Sessões, duração, jogadores, nível e experiência previstos (DND-167): preenchem o que está vazio na preparação. Só para o mestre. */
        defaults: { type: Schema.Types.Mixed },
        /** Grupo que o mestre espera, usado na dificuldade enquanto não há fichas de jogadores (DND-146). */
        expectedParty: { type: Schema.Types.Mixed },
        /** Aventura ou campanha de onde a preparação veio: só para o mestre. */
        copiedFrom: { type: String },
        /** Versão usada, revisão do plano da origem e data da cópia (DND-179): só referência, sem sincronização. */
        copiedVersion: { type: Schema.Types.Mixed },
        /** O que os jogadores podem fazer com personagens (DND-168). Ausente: tudo ligado. */
        characterOptions: { create: Boolean, link: Boolean, pregens: Boolean, swap: Boolean },
        status: { type: String, enum: ["active", "archived"] as const, default: "active" },
        coverKey: String,
        coverUrl: String,
        archivedAt: Date,
        invite: { token: { type: String, select: false }, rotatedAt: Date },
        accessVersion: { type: Number, default: 1 },
        table: tableSchema,
        revision: { type: Number, default: 0 },
        /** Última ordem interna usada em uma rolagem. Nunca é entregue: contaria aos jogadores que houve rolagens restritas. */
        rollSequence: Number,
    },
    { timestamps: true, collection: "campaigns" },
)
campaign.index({ ownerId: 1, status: 1, updatedAt: -1 })
campaign.index({ "invite.token": 1 }, { unique: true, partialFilterExpression: { "invite.token": { $type: "string" } } })

const member = new Schema(
    {
        campaignId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        userId: { type: String, required: true, immutable: true },
        role: { type: String, enum: ["owner", "player"] as const, required: true, immutable: true },
        status: { type: String, enum: ["joined", "left", "removed"] as const, default: "joined" },
        primaryColor: { type: String, required: true, match: /^#[a-f0-9]{6}$/ },
        invitedBy: String,
        joinedAt: { type: Date, default: Date.now },
        leftAt: Date,
        /** "Estou pronto" (DND-171). Só vale com estas fichas ainda na mesa: quem lê usa `server/readiness.ts`. */
        readiness: { type: Schema.Types.Mixed },
        /** Primeira vez que ficou pronto nesta participação. */
        readiedAt: Date,
        removedAt: Date,
    },
    { timestamps: true, collection: "campaign_members" },
)
member.index({ campaignId: 1, userId: 1 }, { unique: true })
member.index({ userId: 1, status: 1 })
member.index({ campaignId: 1, status: 1 })

export const CampaignModel = (models.Campaign as Model<InferSchemaType<typeof campaign>>) || model("Campaign", campaign)
export const MemberModel = (models.CampaignMember as Model<InferSchemaType<typeof member>>) || model("CampaignMember", member)
