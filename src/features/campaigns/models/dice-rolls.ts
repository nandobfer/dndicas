import { Schema, model, models, type Model } from "mongoose"
import type { Entry, Visibility } from "../dice/schema"

export type RecordRoll = Omit<Entry, "visibility" | "with"> & {
    /** Ausente nos registros anteriores à DND-104, que são públicos. */
    visibility?: Visibility
    /** Vínculos que leem a rolagem privada, além do mestre. */
    readers?: string[]
    /** Pedido de teste respondido por esta rolagem. */
    check?: string
    campaignId: string
    operation: string
    signature: string
    rollId: string
    sceneId: string
    version: number
    accessVersion: number
    memberId: string
    actor: string
    realUserId: string
    createdAt: Date
}
const schema = new Schema<RecordRoll>(
    {
        campaignId: String,
        operation: String,
        signature: String,
        rollId: String,
        sceneId: String,
        version: Number,
        accessVersion: Number,
        memberId: String,
        actor: String,
        realUserId: String,
        createdAt: Date,
        sequence: Number,
        sessionId: String,
        label:String,
        visibility: String,
        readers: { type: [String], default: undefined },
        check: String,
        author: { memberId: String, name: String, primaryColor: String },
        result: Schema.Types.Mixed,
    },
    { collection: "campaign_dice_rolls" },
)
schema.index({ campaignId: 1, operation: 1 }, { unique: true })
schema.index({ rollId: 1 }, { unique: true })
schema.index({ campaignId: 1, sequence: -1 }, { unique: true })
schema.index({ campaignId: 1, sessionId: 1, sequence: -1 })
export const DiceRolls = (models.CampaignDiceRoll as Model<RecordRoll>) || model("CampaignDiceRoll", schema)
