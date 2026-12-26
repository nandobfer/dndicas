import { Schema, model, models, type Model, type InferSchemaType, type Types } from "mongoose"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import { CharacterItem } from "@/features/character-sheets/models/character-item"
import { CharacterSpell } from "@/features/character-sheets/models/character-spell"
import { CharacterAttack } from "@/features/character-sheets/models/character-attack"
import { CharacterTrait } from "@/features/character-sheets/models/character-trait"
import { CharacterFeat } from "@/features/character-sheets/models/character-feat"
import type { PregenBrief } from "../pregens/types"

const common = {
    conditions: [String],
    focus: String,
    campaignId: { type: String, required: true },
    createdBy: { type: String, required: true },
    updatedBy: String,
    operation: { type: String, required: true },
    revision: { type: Number, default: 1 },
    active: { type: Boolean, default: true },
    portraitKey: String,
    portraitAsset: String,
    portraitFrame: Schema.Types.Mixed,
} as const
function embedded<T>(schema: Schema<T>) {
    const child = schema.clone()
    child.set("excludeIndexes", true)
    return child
}
/** Uma ficha inteira num documento: a do personagem da campanha e a do banco de preparados. */
export interface SheetAggregate {
    conditions: string[]
    focus?: string | null
    campaignId: string
    createdBy: string
    updatedBy: string
    revision: number
    active: boolean
    portraitKey?: string
    portraitAsset?: string
    portraitFrame?: unknown
    sourceSheetId?: string
    operation: string
    sheet: InstanceType<typeof CharacterSheet>
    items: Types.DocumentArray<InstanceType<typeof CharacterItem>>
    spells: Types.DocumentArray<InstanceType<typeof CharacterSpell>>
    attacks: Types.DocumentArray<InstanceType<typeof CharacterAttack>>
    traits: Types.DocumentArray<InstanceType<typeof CharacterTrait>>
    feats: Types.DocumentArray<InstanceType<typeof CharacterFeat>>
    /** O que acompanha a ficha, separado por quem lê (DND-170). */
    brief?: PregenBrief
}
interface CharacterAggregate extends SheetAggregate {
    memberId: string
    /** Personagem preparado de onde esta cópia veio (DND-168). */
    pregenId?: string
    /** Pedidos que reabriram esta cópia. Com `operation`, impedem que a repetição de um pedido já atendido valha de novo. */
    reopenedBy: string[]
}
/** Campos do Mongoose para um `SheetAggregate`. */
export const sheetFields = () => ({
    ...common,
    sourceSheetId: String,
    sheet: { type: embedded(CharacterSheet.schema), required: true },
    items: [embedded(CharacterItem.schema)],
    spells: [embedded(CharacterSpell.schema)],
    attacks: [embedded(CharacterAttack.schema)],
    traits: [embedded(CharacterTrait.schema)],
    feats: [embedded(CharacterFeat.schema)],
    brief: Schema.Types.Mixed,
})
const character = new Schema<CharacterAggregate>(
    {
        ...sheetFields(),
        memberId: { type: String, required: true },
        pregenId: String,
        reopenedBy: [String],
    },
    { timestamps: true, collection: "campaign_characters" },
)
character.index(
    { campaignId: 1, memberId: 1, sourceSheetId: 1 },
    { unique: true, partialFilterExpression: { sourceSheetId: { $type: "string" } } },
)
// Uma cópia por jogador e preparado: escolher de novo o mesmo personagem reabre a dele, com a evolução.
character.index({ campaignId: 1, memberId: 1, pregenId: 1 }, { unique: true, partialFilterExpression: { pregenId: { $type: "string" } } })
const npc = new Schema(
    {
        ...common,
        sourceKind: { type: String, enum: ["monster", "userNpc", "custom"] as const, required: true },
        sourceId: String,
        instanceNumber: { type: Number, required: true },
        statBlock: { type: Schema.Types.Mixed, required: true },
        masterNotes: String,
        hpCurrent: { type: Number, required: true },
        hpMax: { type: Number, required: true },
        hpTemp: { type: Number, default: 0 },
        roll: Schema.Types.Mixed,
        controllerMemberId: String,
        permissions: { read: Boolean, edit: Boolean, move: Boolean },
    },
    { timestamps: true, collection: "campaign_npcs", minimize: false },
)
npc.index({ campaignId: 1, controllerMemberId: 1, active: 1 })
for (const schema of [npc, character]) schema.index({ campaignId: 1, createdBy: 1, operation: 1 }, { unique: true })
export const Characters = (models.CampaignCharacter as Model<InferSchemaType<typeof character>>) || model("CampaignCharacter", character)
export const Npcs = (models.CampaignNpc as Model<InferSchemaType<typeof npc>>) || model("CampaignNpc", npc)

// Uma rolagem abandonada expira sem criar uma instância nem copiar seu retrato.
const hpPreview = new Schema(
    {
        campaignId: String,
        createdBy: String,
        operation: String,
        sourceKind: String,
        sourceId: String,
        formula: String,
        constitution: Number,
        roll: { type: Schema.Types.Mixed, required: true },
        expiresAt: { type: Date, required: true, expires: 0 },
    },
    { collection: "campaign_hp_previews" },
)
export const HpPreviews = (models.CampaignHpPreview as Model<InferSchemaType<typeof hpPreview>>) || model("CampaignHpPreview", hpPreview)
