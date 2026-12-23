import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DomainError } from "@/lib/api/route"
import { withBasePath } from "@/lib/base-path"
import { CampaignModel } from "../../models"
import { Barriers } from "../../models/barriers"
import { Maps, MapAssets, MapVersions } from "../../models/maps"
import { Assets } from "../../models/media"
import { Scenes } from "../../models/scenes"
import { scenePreps, type ScenePrepDoc } from "../../models/scene-prep"
import { sourceKey } from "../../scene-prep/candidates"
import { PLACE_FAILURES, type Exposure, type PlaceFailure } from "../../scene-prep/constants"
import type { LinkedSceneDto, PlaceDto, PlaceEstimateDto, PlaceImageDto, PlaceMapDto, PlaceRunDto, PlacesDto } from "../../scene-prep/dto"
import { NO_EDIT, type PlaceSource } from "../../scene-prep/schema"
import { scenesOf } from "../session-prep/blocks"
import { isPlayed, requireSession } from "../session-prep/access"
import { livedEntries } from "../plan/facts"
import { planDocOf } from "../chapters/round"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { drawSource, openSource, placeFailure } from "./extract"
import { inspectionPrice, loadInspector, modelOf } from "./inspect"

/** Leituras da preparação de lugares (DND-136), só para o mestre e montadas campo a campo. */

const failureText = (code: PlaceFailure | undefined) => (code ? PLACE_FAILURES[code] : null)
const step = ({ state, failure }: { state: ScenePrepDoc["origin"]["state"]; failure?: PlaceFailure }) => ({ state, failure: state === "failed" ? failureText(failure) : null })

/** Mapas pela versão que a preparação guardou. A calibração feita depois conta, porque o arquivo é o mesmo; outra imagem, não. */
async function mapDtos(campaignId: string, prepared: string[]): Promise<Map<string, PlaceMapDto>> {
    const own = prepared.length ? await MapVersions.find({ campaignId, _id: { $in: prepared } }).select("mapId assetId").lean() : []
    const [maps, versions, assets] = await Promise.all([
        Maps.find({ campaignId, _id: { $in: own.map((row) => row.mapId) } }).lean(),
        MapVersions.find({ campaignId, mapId: { $in: own.map((row) => row.mapId) }, assetId: { $in: own.map((row) => row.assetId) } }).sort({ version: 1 }).lean(),
        MapAssets.find({ campaignId, _id: { $in: own.map((row) => row.assetId) } }).select("width height exposure").lean(),
    ])
    const byMap = new Map(maps.map((row) => [String(row._id), row]))
    const latest = new Map(versions.map((row) => [`${row.mapId}:${row.assetId}`, row]))
    const byAsset = new Map(assets.map((row) => [String(row._id), row]))
    return new Map(
        own.flatMap((row) => {
            const map = byMap.get(row.mapId)
            const version = latest.get(`${row.mapId}:${row.assetId}`)
            const asset = byAsset.get(row.assetId)
            if (!map || !version || !asset) return []
            const [id, versionId] = [String(map._id), String(version._id)]
            const url = withBasePath(`/api/campaigns/${campaignId}/maps/${id}/versions/${versionId}`)
            return [[String(row._id), { id, name: map.name, versionId, replacedBy: map.currentVersionId === versionId ? null : map.currentVersionId, version: version.version, revision: map.revision, image: `${url}/image`, thumbnail: `${url}/thumbnail`, width: asset.width, height: asset.height, calibrated: version.calibrated, exposure: asset.exposure ?? null, archived: map.status === "archived" }]]
        }),
    )
}
async function imageDtos(campaignId: string, ids: string[]): Promise<Map<string, PlaceImageDto>> {
    const rows = ids.length ? await Assets.find({ campaignId, _id: { $in: ids }, status: "ready" }).select("name exposure").lean() : []
    return new Map(rows.map((row) => [String(row._id), { id: String(row._id), name: row.name, image: withBasePath(`/api/campaigns/${campaignId}/media/${row._id}/file`), exposure: (row.exposure as Exposure | undefined) ?? null }]))
}
async function sceneDtos(campaignId: string, ids: string[]): Promise<Map<string, LinkedSceneDto>> {
    if (!ids.length) return new Map()
    const [scenes, barriers, campaign] = await Promise.all([Scenes.find({ campaignId, _id: { $in: ids } }).lean(), Barriers.find({ campaignId, sceneId: { $in: ids } }).lean(), CampaignModel.findById(campaignId).select("table").lean()])
    const versions = await MapVersions.find({ campaignId, _id: { $in: scenes.map((scene) => scene.mapVersionId) } }).select("assetId").lean()
    const assets = await MapAssets.find({ campaignId, _id: { $in: versions.map((row) => row.assetId) } }).select("width height").lean()
    const sizes = new Map(versions.map((row) => [String(row._id), assets.find((asset) => String(asset._id) === row.assetId)]))
    const graphs = new Map(barriers.map((row) => [row.sceneId, row.draft ?? row.live]))
    const live = new Set([campaign?.table?.activeScene?.sceneId, ...(campaign?.table?.floors ?? []).map((floor) => floor.sceneId)])
    return new Map(scenes.map((scene) => {
        const id = String(scene._id)
        return [id, { id, name: scene.name, revision: scene.revision, mapId: scene.mapId, mapVersionId: scene.mapVersionId, width: sizes.get(scene.mapVersionId)?.width ?? 0, height: sizes.get(scene.mapVersionId)?.height ?? 0, live: live.has(id), walls: graphs.get(id)?.walls.length ?? 0, doors: graphs.get(id)?.doors.length ?? 0 }]
    }))
}

function runDto(doc: ScenePrepDoc, maps: ReadonlyMap<string, PlaceMapDto>, images: ReadonlyMap<string, PlaceImageDto>): PlaceRunDto {
    const { image, review, inspection } = doc
    const ready = image.state === "done"
    const map = (ready && image.versionId && maps.get(image.versionId)) || null
    const asset = (ready && image.assetId && images.get(image.assetId)) || null
    // O recurso foi excluído depois: a parte volta a esperar uma escolha.
    const lost = ready && ((image.mapId && !map) || (image.assetId && !asset))
    return {
        revision: doc.revision,
        running: doc.tasks.length > 0,
        kind: doc.kind,
        name: doc.name,
        source: doc.source,
        edit: doc.edit,
        origin: { ...step(doc.origin), candidates: doc.origin.candidates },
        image: { ...(lost ? { state: "failed" as const, failure: PLACE_FAILURES.missing } : step(image)), map, asset },
        review: { ...step(review), findings: review.findings, confirmedAt: review.confirmedAt ? new Date(review.confirmedAt).toISOString() : null },
        inspection: inspection && { ...step(inspection), key: inspection.key, area: inspection.area ?? null, findings: inspection.findings ?? [], grid: !!inspection.grid, limitUsd: inspection.limitUsd },
        scene: step(doc.scene),
    }
}

/** As cenas de uma sessão, com a preparação de cada uma. */
export async function readPlaces(master: Master, sessionId: string): Promise<PlacesDto> {
    const { campaignId } = master
    const [{ available }, plan] = await Promise.all([loadInspector(), planDocOf(campaignId)])
    const content = contentOf(plan)
    requireSession(content, sessionId)
    const nodes = scenesOf(content, sessionId)
    const docs = await scenePreps().find({ campaignId, _id: { $in: nodes.map((node) => node.id) } }).toArray()
    const [maps, images, scenes] = await Promise.all([
        mapDtos(campaignId, docs.flatMap((doc) => doc.image.versionId ?? [])),
        imageDtos(campaignId, docs.flatMap((doc) => doc.image.assetId ?? [])),
        sceneDtos(campaignId, nodes.flatMap((node) => node.sceneId ?? [])),
    ])
    const lived = await livedEntries(campaignId, content)
    const byId = new Map(docs.map((doc) => [doc._id, doc]))
    return {
        campaignId,
        planRevision: plan?.revision ?? 0,
        canEdit: master.status === "active",
        ai: { available, reason: available ? null : PLACE_FAILURES.unavailable },
        places: nodes.map((node): PlaceDto => {
            const doc = byId.get(node.id)
            return { id: node.id, sessionId, title: node.title, summary: node.summary, played: isPlayed(content, node.id, lived), sceneId: node.sceneId ?? null, imageId: node.imageId ?? null, linked: scenes.get(node.sceneId ?? "") ?? null, run: doc ? runDto(doc, maps, images) : null }
        }),
    }
}

export async function estimatePlaces(scenes: number): Promise<PlaceEstimateDto> {
    const { settings, available } = await loadInspector()
    const each = available ? await inspectionPrice(settings) : null
    return { scenes, eachUsd: each, totalUsd: each === null ? null : each * scenes, model: available ? modelOf(settings) : null }
}

/** Páginas já desenhadas para a tela de recorte: abrir um PDF grande a cada clique custaria caro. */
const drawn = new Map<string, Promise<Uint8Array>>()
const KEPT = 24
const PREVIEW = 2000
export async function sourcePicture(campaignId: string, source: PlaceSource): Promise<Uint8Array> {
    const key = `${campaignId}:${sourceKey(source)}`
    const known = drawn.get(key)
    if (known) return known
    const drawing = (async () => {
        const dir = await mkdtemp(join(tmpdir(), "dndicas-place-"))
        try {
            return new Uint8Array((await drawSource(await openSource(campaignId, source, dir), NO_EDIT, { side: PREVIEW, format: "jpeg" })).data)
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })()
    drawn.set(key, drawing)
    if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value!)
    return drawing.catch((error: unknown) => {
        drawn.delete(key)
        const { code } = placeFailure(error)
        throw new DomainError(code === "missing" ? 404 : 502, PLACE_FAILURES[code])
    })
}
