import { Schema, model, models, type Model } from "mongoose"
import type { Grid, Dimensions, VideoType } from "../maps/schema"
import type { Exposure } from "../scene-prep/constants"
import type { ImageEdit, PlaceSource } from "../scene-prep/schema"
type Entry = { campaignId: string; createdAt: Date; createdBy: string; operation: string }
export type Resource = Entry & {
    name: string
    currentVersionId: string
    revision: number
    updatedBy: string
    updatedAt: Date
    status: "active" | "archived"
}
/** Vídeo do mapa. `storageKey` guarda a imagem estática, então quem só lê imagem não precisa conhecê-lo. */
export type AssetVideo = {
    key: string
    /** Onde o navegador grava. O endereço de envio nunca aponta para o arquivo que a mesa lê. */
    upload: string
    /** Tamanho reservado, conferido contra o que chegou. */
    declared: number
    type: VideoType
    size?: number
    durationMs?: number
    /** Processamento em curso até este instante: dois pedidos nunca tratam o mesmo envio. */
    until?: number
}
type Version = Entry & { mapId: string; assetId: string; version: number; grid: Grid; calibrated: boolean; command: string }
/** De onde a imagem saiu (DND-136). `kept`: mesmo tamanho da versão de origem, então a grade e as paredes dela valem aqui. */
export type ImageOrigin = { source: PlaceSource; edit: ImageEdit; kept?: string }
export type Asset = Entry & { updatedAt: Date } & Dimensions & {
        storageKey: string
        thumbnailKey: string
        mimeType: string
        size: number
        video?: AssetVideo
        state: "pending" | "ready" | "cleanup"
        /** Quem pode ver a imagem, decidido pelo mestre. Ausente: ninguém conferiu. */
        exposure?: Exposure
        origin?: ImageOrigin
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
    { ...shared, width: Number, height: Number, size: Number, mimeType: String, storageKey: String, thumbnailKey: String, video: Schema.Types.Mixed, state: String, exposure: String, origin: Schema.Types.Mixed },
    { timestamps: true, collection: "campaign_map_assets" },
)
maps.index({ campaignId: 1, status: 1, updatedAt: -1 })
maps.index({ campaignId: 1, operation: 1 }, { unique: true })
versions.index({ campaignId: 1, operation: 1 }, { unique: true })
versions.index({ campaignId: 1, mapId: 1, version: 1 }, { unique: true })
assets.index({ campaignId: 1, state: 1, createdAt: 1 })
/** A rotina de 1 minuto procura os envios abandonados da preparação de lugares em todas as campanhas. */
assets.index({ state: 1, createdAt: 1 }, { partialFilterExpression: { "origin.source": { $exists: true } } })
export const Maps = (models.CampaignMap as Model<Resource>) || model("CampaignMap", maps)
export const MapVersions = (models.CampaignMapVersion as Model<Version>) || model("CampaignMapVersion", versions)
export const MapAssets = (models.CampaignMapAsset as Model<Asset>) || model("CampaignMapAsset", assets)
