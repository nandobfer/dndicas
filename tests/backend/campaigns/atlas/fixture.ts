import { randomUUID } from "node:crypto"
import { atlasRoute } from "@/features/campaigns/server/atlas/route"
import type { AtlasCardDto, AtlasDto, AtlasMapDto, AtlasSavedDto } from "@/features/campaigns/atlas/types"
import { Maps, MapAssets, MapVersions } from "@/features/campaigns/models/maps"
import type { Exposure } from "@/features/campaigns/scene-prep/constants"
import { addEntry, caller, read, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

export const atlas = caller("atlas", atlasRoute as unknown as Handler)
export const party = { mode: "party", memberIds: [] as string[] }
export const master = { mode: "master", memberIds: [] as string[] }
const grid = { type: "square", size: 50, offsetX: 0, offsetY: 0 }

/** Uma versão de mapa pronta. `covers`: a versão da qual esta é uma cópia com áreas cobertas, nas mesmas coordenadas. */
export async function addMap({ name = "Mapa", width = 1000, height = 800, exposure, covers, mapId, campaignId = world.id, calibrated = true }: { name?: string; width?: number; height?: number; exposure?: Exposure; covers?: string; mapId?: string; campaignId?: string; calibrated?: boolean } = {}) {
    const common = { campaignId, createdBy: U.gm }
    const map = mapId ? await Maps.findById(mapId) : await Maps.create({ ...common, operation: randomUUID(), name, currentVersionId: "pendente", revision: 1, updatedBy: U.gm, status: "active" })
    const key = randomUUID()
    const asset = await MapAssets.create({
        ...common,
        operation: randomUUID(),
        width,
        height,
        size: 10,
        mimeType: "image/png",
        storageKey: `mapa/${key}`,
        thumbnailKey: `mini/${key}`,
        state: "ready",
        ...(exposure ? { exposure } : {}),
        ...(covers ? { origin: { source: { source: "map", id: String(map!._id), versionId: covers }, edit: {}, kept: covers } } : {}),
    })
    const total = await MapVersions.countDocuments({ mapId: String(map!._id) })
    const version = await MapVersions.create({ ...common, operation: randomUUID(), mapId: String(map!._id), assetId: String(asset._id), version: total + 1, grid, calibrated, command: "" })
    await Maps.updateOne({ _id: map!._id }, { $set: { currentVersionId: String(version._id) } })
    return { mapId: String(map!._id), versionId: String(version._id), assetId: String(asset._id), key: `mapa/${key}` }
}
export type TestMap = Awaited<ReturnType<typeof addMap>>
export const imageOf = ({ mapId, versionId }: TestMap) => ({ mapId, versionId })

export const overview = (as = U.gm, member?: string) => read(atlas(member ? `?as=${member}` : "", "GET", undefined, { as })) as Promise<AtlasDto>
export const mapOf = (id: string, as = U.gm, member?: string) => read(atlas(`nodes/${id}${member ? `?as=${member}` : ""}`, "GET", undefined, { as })) as Promise<AtlasMapDto>
export const card = (entryId: string, as = U.gm) => read(atlas(`places/${entryId}`, "GET", undefined, { as })) as Promise<AtlasCardDto>
export const addLocation = (title: string, over: Record<string, unknown> = {}) => addEntry({ kind: "location", title, body: "", ...over })
export const addPlace = (body: Record<string, unknown>) => read(atlas("nodes", "POST", body), 201) as Promise<AtlasSavedDto>
export const patchPlace = async (id: string, body: Record<string, unknown>, status = 200) => {
    const revision = (await overview()).places.find((place) => place.id === id)!.master!.revision
    return read(atlas(`nodes/${id}`, "PATCH", body, { rev: revision }), status)
}
export const addMark = (nodeId: string, body: Record<string, unknown> = {}, status = 201) => read(atlas(`nodes/${nodeId}/marks`, "POST", { shape: "point", points: [{ x: 100, y: 100 }], color: "#fbbf24", ...body }, {}), status) as Promise<AtlasSavedDto>
export const stop = (entryId: string) => ({ id: randomUUID(), entryId })
export const addJourney = (body: Record<string, unknown>, status = 201) => read(atlas("journeys", "POST", { kind: "traveled", name: "Viagem", color: "#60a5fa", ...body }), status) as Promise<AtlasSavedDto>

/** Região → cidade → taverna → porão, cada um com o próprio mapa e o ponto no mapa de quem o contém. */
export async function buildRegion({ visibility = party as Record<string, unknown> } = {}) {
    const map = () => addMap({ exposure: "players" })
    const entries: Record<string, { id: string; revision: number }> = {}
    const places: Record<string, string> = {}
    const maps: Record<string, TestMap> = {}
    let parentId: string | null = null
    for (const [key, title, level] of [["region", "Baróvia", "region"], ["city", "Vallaki", "city"], ["tavern", "Estalagem Água Azul", "building"], ["cellar", "Porão das Pedras", null]] as const) {
        entries[key] = await addLocation(title, { visibility })
        maps[key] = await map()
        const place: AtlasSavedDto = await addPlace({ entryId: entries[key]!.id, parentId, level, map: imageOf(maps[key]!), point: parentId ? { x: 300, y: 200 } : null })
        places[key] = place.id
        await patchPlace(place.id, { visibility, playerVersionId: maps[key]!.versionId })
        if (parentId) {
            const mark = (await mapOf(parentId)).marks.find((item) => item.entryId === entries[key]!.id)!
            await read(atlas(`marks/${mark.id}`, "PATCH", { visibility }, { rev: 1 }))
        }
        parentId = place.id
    }
    return { entries, places, maps } as { entries: Record<"region" | "city" | "tavern" | "cellar", { id: string; revision: number }>; places: Record<"region" | "city" | "tavern" | "cellar", string>; maps: Record<"region" | "city" | "tavern" | "cellar", TestMap> }
}
