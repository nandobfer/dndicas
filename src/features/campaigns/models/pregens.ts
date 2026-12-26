import { Schema, model, models, type Model } from "mongoose"
import { sheetFields, type SheetAggregate } from "./preparation"

/**
 * Personagem preparado pelo mestre (DND-168). Fica fora de `campaign_characters` porque combate, diário, IA, recompensas e
 * dificuldade leem aquela coleção como "o grupo", e um modelo não joga.
 */
export interface PregenAggregate extends SheetAggregate {
    /** Os jogadores só veem os disponíveis. */
    available: boolean
    /** Escrito pela IA e ainda não aprovado (DND-170): não pode ser disponibilizado. */
    review?: boolean
    /** Participante que ocupa a vaga e a cópia que ele joga. */
    claimedBy?: string
    characterId?: string
    claimedAt?: Date
}
const pregen = new Schema<PregenAggregate>(
    {
        ...sheetFields(),
        available: { type: Boolean, default: false },
        review: Boolean,
        claimedBy: String,
        characterId: String,
        claimedAt: Date,
    },
    { timestamps: true, collection: "campaign_pregens" },
)
pregen.index({ campaignId: 1, createdBy: 1, operation: 1 }, { unique: true })
pregen.index({ campaignId: 1, active: 1, available: 1 })
// Uma vaga por jogador, garantida pelo banco.
pregen.index({ campaignId: 1, claimedBy: 1 }, { unique: true, partialFilterExpression: { claimedBy: { $type: "string" } } })
export const Pregens = (models.CampaignPregen as Model<PregenAggregate>) || model<PregenAggregate>("CampaignPregen", pregen)
