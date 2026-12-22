import { Schema, model, models, type Model } from "mongoose"
import type { Token } from "../tokens/schema"
type Scope = { campaignId: string; sceneId: string }
export type Row = Scope & { id: string; live: Token | null; base?: Token | null; draft?: Token | null }
/** `carried`: membro que só acompanhou o grupo; muda apenas de posição e fica fora da colisão e das permissões. */
export type Change = { id: string; before: Token | null; after: Token | null; carried?: boolean }
export type Operation = Scope & {
    actor: string
    draft: boolean
    operation: string
    command: string
    sequence: number
    state: "undo" | "redo" | "done"
    changes: Change[]
}
type Asset = {
    campaignId: string
    key: string
    mime: string
    ratio: number
    operation: string
    state: "ready" | "pending" | "cleanup"
    mediaId?: string
    createdAt: Date
}
const scope = { campaignId: String, sceneId: String },
    mixed = Schema.Types.Mixed
const rows = new Schema<Row>(
    { ...scope, id: String, live: mixed, base: mixed, draft: mixed },
    { id: false, timestamps: true, collection: "campaign_scene_tokens" },
)
rows.index({ campaignId: 1, sceneId: 1, id: 1 }, { unique: true })
for (const field of ["characterId", "npcId", "assetId", "layer"]) rows.index({ campaignId: 1, ["live." + field]: 1 })
const ops = new Schema<Operation>(
    { ...scope, actor: String, draft: Boolean, operation: String, command: String, sequence: Number, state: String, changes: [mixed] },
    { timestamps: true, collection: "campaign_token_operations" },
)
ops.index({ campaignId: 1, operation: 1 }, { unique: true })
ops.index({ campaignId: 1, sceneId: 1, actor: 1, draft: 1, state: 1, sequence: -1 })
const assets = new Schema<Asset>(
    { campaignId: String, key: String, mime: String, ratio: Number, operation: String, state: String, mediaId: String },
    { timestamps: true, collection: "campaign_token_assets" },
)
assets.index({ campaignId: 1, operation: 1 }, { unique: true })
export const Tokens = (models.SceneToken as Model<Row>) || model("SceneToken", rows)
export const TokenOps = (models.TokenOperation as Model<Operation>) || model("TokenOperation", ops)
export const TokenAssets = (models.TokenAsset as Model<Asset>) || model("TokenAsset", assets)
