import { Schema, model, models, type Model } from "mongoose"
import type { Draft } from "../battlemaps/schema"
type Entry = { campaignId: string; owner: string; id: string; revision: number; data: Draft; operation: string; signature: string }
const schema = new Schema<Entry>(
    { campaignId: String, owner: String, id: String, revision: Number, data: Schema.Types.Mixed, operation: String, signature: String },
    { timestamps: true, id: false, collection: "campaign_battlemap_versions", minimize: false },
)
schema.index({ campaignId: 1, id: 1, revision: -1 }, { unique: true })
schema.index({ campaignId: 1, operation: 1 }, { unique: true })
schema.index({ campaignId: 1, owner: 1, createdAt: -1 })
// Geometria salva por versão de mapa (DND-117): `savedGeometry` na criação de cena e na preparação do mestre.
schema.index({ campaignId: 1, "data.versionId": 1, createdAt: -1 }, { partialFilterExpression: { "data.lastSaved": { $exists: true } } })
export const Versions = (models.BattlemapVersion as Model<Entry>) || model("BattlemapVersion", schema)
