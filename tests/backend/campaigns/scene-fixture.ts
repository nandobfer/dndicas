import { randomUUID } from "node:crypto"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Scenes } from "@/features/campaigns/models/scenes"

/** Um mapa pronto e calibrado, com o arquivo dele. */
export async function seedMap(campaignId: string, name: string, { exposure, calibrated = true }: { exposure?: "master" | "players"; calibrated?: boolean } = {}) {
    const entry = { campaignId, operation: randomUUID(), createdBy: "gm" }
    const asset = await MapAssets.create({ ...entry, width: 640, height: 480, state: "ready", storageKey: `secret/${name}`, mimeType: "image/png", ...(exposure ? { exposure } : {}) })
    const map = new Maps({ ...entry, status: "active", name })
    const mapId = String(map._id)
    const mapVersionId = String((await MapVersions.create({ ...entry, mapId, version: 1, assetId: String(asset._id), grid: initialGrid, calibrated }))._id)
    map.currentVersionId = mapVersionId
    await map.save()
    return { mapId, mapVersionId, assetId: String(asset._id) }
}
/** Uma cena guardada, com mapa próprio, que ainda não foi para a mesa. */
export async function seedScene(campaignId: string, name: string, options: Parameters<typeof seedMap>[2] = {}) {
    const map = await seedMap(campaignId, `Mapa ${name}`, options)
    const scene = await Scenes.create({ campaignId, name, createdBy: "gm", revision: 1, grid: initialGrid, mapId: map.mapId, mapVersionId: map.mapVersionId })
    return { id: String(scene._id), ...map }
}
export const tableOf = async (campaignId: string) => (await CampaignModel.findById(campaignId).lean())!.table
