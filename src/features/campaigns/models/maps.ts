import { Schema, model, models, type Model } from "mongoose"
import type { Grid, Dimensions } from "../maps/schema"
type Entry = { campaignId: string; createdAt: Date; createdBy: string; operation: string }
export type Resource = Entry & {
    name: string
    currentVersionId: string
    revision: number
    updatedBy: string
    updatedAt: Date
    status: "active" | "archived"
}
type Version = Entry & { mapId: string; assetId: string; version: number; grid: Grid; calibrated: boolean; command: string }
export type Asset = Entry & { updatedAt: Date } & Dimensions & {
        storageKey: string
        thumbnailKey: string
        mimeType: string
        size: number
        state: "pending" | "ready" | "cleanup"
    }
const shared = { campaignId: { type: String, required: true }, createdBy: String, operation: { type: String, required: true } }
const maps = new Schema<Resource>(
    { ...shared, name: String, currentVersionId: String, revision: Number, updatedBy: String, status: String },
    { timestamps: true, collection: "campaign_maps" },
)
const versions = new Schema<Version>(
    { ...shared, mapId: String, assetId: String, version: Number, grid: Schema.Types.Mixed, calibrated: Boolean, command: String },
    { timestamps: true, collection: "campaign_map_versions" },
)
const assets = new Schema<Asset>(
    { ...shared, width: Number, height: Number, size: Number, mimeType: String, storageKey: String, thumbnailKey: String, state: String },
    { timestamps: true, collection: "campaign_map_assets" },
)
maps.index({ campaignId: 1, status: 1, updatedAt: -1 })
maps.index({ campaignId: 1, operation: 1 }, { unique: true })
versions.index({ campaignId: 1, operation: 1 }, { unique: true })
versions.index({ campaignId: 1, mapId: 1, version: 1 }, { unique: true })
assets.index({ campaignId: 1, state: 1, createdAt: 1 })
export const Maps = (models.CampaignMap as Model<Resource>) || model("CampaignMap", maps)
export const MapVersions = (models.CampaignMapVersion as Model<Version>) || model("CampaignMapVersion", versions)
export const MapAssets = (models.CampaignMapAsset as Model<Asset>) || model("CampaignMapAsset", assets)
