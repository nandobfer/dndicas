import mongoose, { type ClientSession } from "mongoose"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { withBasePath } from "@/lib/base-path"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { CAMPAIGNS_PLAY_PERMISSION, CAMPAIGN_EVENTS } from "../constants"
import { gridSchema, initialGrid, VIDEO_LIMITS, type MapItem, type MapVideo } from "../maps/schema"
import { Maps, MapAssets, MapVersions, type Asset, type Resource } from "../models/maps"
import { requireReadingOwner, requireCampaignOwner, missing } from "./access"
import { stageAsset, discardAsset, readAsset } from "./map-assets"
import { reserveVideo, stageVideo } from "./map-video"

const invalid = () => new DomainError(400, "Confira os dados do mapa.")
const conflict = () => new DomainError(409, "O mapa mudou. Guarde as alterações e reabra o editor.")
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const result = (item: MapItem, status = 200) => ok(item, { status, headers: { ...headers, "X-Revision": String(item.revision) } })
const name = z.string().trim().min(1).max(120)
const id = z.string().regex(/^[a-f0-9]{24}$/)
const filters = z.strictObject({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    q: z.string().max(120).default(""),
    status: z.enum(["active", "archived"]).default("active"),
})
async function resource(campaignId: string, mapId: string, session: ClientSession | null = null) {
    const map = await Maps.findOne({ campaignId, _id: mapId }).session(session)
    if (!map) throw missing()
    return map
}
export async function snapshot(campaignId: string, mapId: string, versionId: string, session: ClientSession | null = null) {
    const v = await MapVersions.findOne({ campaignId, mapId, _id: versionId }).session(session)
    if (!v) throw missing()
    const asset = await MapAssets.findOne({ campaignId, _id: v.assetId, state: "ready" }).session(session)
    if (!asset) throw missing()
    return { v, asset }
}
/** O vídeo só aparece depois de conferido. A imagem estática segue nos campos de sempre. */
export const videoOf = ({ video }: Pick<Asset, "video">, url: string): { video?: MapVideo } =>
    video?.durationMs && video.size ? { video: { url, type: video.type, durationMs: video.durationMs, size: video.size } } : {}
async function dto(map: Resource & { _id: unknown }, versionId = map.currentVersionId): Promise<MapItem> {
    const id = String(map._id),
        { v, asset } = await snapshot(map.campaignId, id, versionId)
    const url = withBasePath(`/api/campaigns/${map.campaignId}/maps/${id}/versions/${versionId}`)
    return {
        id,
        name: map.name,
        status: map.status,
        revision: map.revision,
        updatedAt: map.updatedAt.toISOString(),
        versionId,
        version: v.version,
        grid: v.grid,
        calibrated: v.calibrated,
        exposure: asset.exposure ?? null,
        width: asset.width,
        height: asset.height,
        image: url + "/image",
        thumbnail: url + "/thumbnail",
        ...videoOf(asset, url + "/video"),
    }
}
async function list(req: Request, campaignId: string) {
    const parsed = filters.safeParse(Object.fromEntries(new URL(req.url).searchParams))
    if (!parsed.success) throw invalid()
    const { page, q, status } = parsed.data,
        filter = { campaignId, status, name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }
    const rows = await Maps.find(filter)
        .sort({ updatedAt: -1, _id: -1 })
        .skip((page - 1) * 12)
        .limit(12)
    return ok({ items: await Promise.all(rows.map((m) => dto(m))), total: await Maps.countDocuments(filter), page }, { headers })
}
async function read(req: Request, campaignId: string, path: string[], actor: string) {
    const [mapId, action, versionId, kind] = path
    if (!mapId) return list(req, campaignId)
    const map = await resource(campaignId, mapId)
    if (!action) return result(await dto(map))
    if (action !== "versions") throw missing()
    if (!versionId) {
        const versions = await MapVersions.find({ campaignId, mapId }).sort({ version: -1 }).select("_id")
        return ok(await Promise.all(versions.map((v) => dto(map, String(v._id)))), { headers })
    }
    if (!id.safeParse(versionId).success || !["image", "thumbnail", "video"].includes(kind)) throw missing()
    const { asset } = await snapshot(campaignId, mapId, versionId),
        file =
            kind === "video"
                ? asset.video && { key: asset.video.key, type: asset.video.type }
                : kind === "thumbnail"
                  ? { key: asset.thumbnailKey, type: "image/webp" }
                  : { key: asset.storageKey, type: asset.mimeType }
    if (!file) throw missing()
    const body = await readAsset(file.key)
    try {
        await requireReadingOwner(campaignId, actor)
    } catch (error) {
        await body.cancel().catch(() => undefined)
        throw error
    }
    return new Response(body, { headers: { ...headers, "Content-Type": file.type } })
}
function check(map: Resource, action: string, revision: number) {
    if (map.revision !== revision || (action === "restore") !== (map.status === "archived")) throw conflict()
}
async function write(req: Request, campaignId: string, path: string[], actor: string, realUserId?: string) {
    const [mapId, suffix] = path,
        action = req.method === "PATCH" ? "edit" : mapId ? suffix : "create"
    if (
        req.method === "PATCH"
            ? path.length !== 1
            : !(path.length === 0 || (path.length === 2 && ["replace", "archive", "restore", "duplicate"].includes(action)))
    )
        throw missing()
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    if (!operation) throw invalid()
    const command = `${action}:${mapId ?? ""}`,
        revision = Number(req.headers.get("If-Match"))
    if (mapId && (!Number.isSafeInteger(revision) || revision < 1)) throw invalid()
    async function replay(session: ClientSession | null) {
        const old = await MapVersions.findOne({ campaignId, operation }).session(session)
        if (!old) return
        if (old.command !== command) throw conflict()
        const current = await resource(campaignId, old.mapId, session)
        if (current.revision !== old.version) throw conflict()
        return current
    }
    const previous = await replay(null)
    if (previous) return result(await dto(previous))
    if (mapId) check(await resource(campaignId, mapId), action, revision)
    const uploading = action === "create" || action === "replace"
    let uploadName: string | undefined
    if (uploading) {
        try {
            uploadName = name.parse(decodeURIComponent(req.headers.get("X-Map-Name") ?? ""))
        } catch {
            throw invalid()
        }
    }
    const edit =
        action === "edit"
            ? z
                  .strictObject({ name: name.optional(), grid: gridSchema.optional() })
                  .refine((v) => !!v.name || !!v.grid)
                  .safeParse(await req.json().catch(() => null)).data
            : undefined
    if (action === "edit" && !edit) throw invalid()
    // O vídeo já está no armazenamento: aqui chegam só a reserva dele e o instante da imagem estática.
    const upload = uploading ? req.headers.get("X-Map-Video") : null,
        poster = z.coerce.number().min(0).max(VIDEO_LIMITS.ms).safeParse(req.headers.get("X-Map-Poster") ?? 0).data
    if (upload && (!id.safeParse(upload).success || poster === undefined)) throw invalid()
    const staged = !uploading
        ? undefined
        : upload
          ? await stageVideo(campaignId, actor, upload, poster!)
          : await stageAsset(req, campaignId, actor, operation)
    const creating = action === "create" || action === "duplicate"
    let committed = false
    try {
        if (staged && (await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)).id !== actor) throw missing()
        const { map, changed } = await mongoose.connection.transaction(async (session) => {
            const campaign = await requireCampaignOwner(campaignId, actor, session)
            // Serializa a confirmação com arquivamento e com outras operações da mesma campanha.
            const replayed = await replay(session)
            if (replayed) return { map: replayed, changed: false }
            campaign.revision++
            await campaign.save({ session })
            const source = mapId ? await resource(campaignId, mapId, session) : undefined
            if (source) check(source, action, revision)
            const prior = source ? await snapshot(campaignId, mapId, source.currentVersionId, session) : undefined
            const map = creating
                ? new Maps({
                      campaignId,
                      operation,
                      createdBy: actor,
                      status: "active",
                      revision: 0,
                      name: source ? `Cópia de ${source.name}`.slice(0, 120) : uploadName,
                  })
                : source!
            if (staged) {
                const claimed = await MapAssets.updateOne({ _id: staged._id, campaignId, state: "pending" }, { state: "ready" }, { session })
                if (!claimed.modifiedCount) throw conflict()
            }
            let grid = edit?.grid ?? prior?.v.grid ?? initialGrid,
                calibrated = !!edit?.grid || !!prior?.v.calibrated
            if (staged && prior) {
                const a = prior.asset,
                    ratio = staged.width / a.width
                if (req.headers.get("X-Reuse-Grid") === "true" && staged.width * a.height === staged.height * a.width) {
                    const next = gridSchema.safeParse({ ...grid, x: grid.x * ratio, y: grid.y * ratio, size: grid.size * ratio })
                    if (!next.success) throw invalid()
                    grid = next.data
                } else {
                    grid = initialGrid
                    calibrated = false
                }
            }
            map.name = edit?.name ?? uploadName ?? map.name
            map.updatedBy = actor
            map.revision++
            if (action === "archive" || action === "restore") map.status = action === "archive" ? "archived" : "active"
            const version = new MapVersions({
                operation,
                command,
                campaignId,
                createdBy: actor,
                mapId: String(map._id),
                assetId: String(staged ? staged._id : prior!.asset._id),
                version: map.revision,
                grid,
                calibrated,
            })
            await version.save({ session })
            map.currentVersionId = String(version._id)
            await map.save({ session })
            return { map, changed: true }
        })
        committed = changed
        if (changed) {
            await recordAudit({
                userId: actor,
                entidade: "MapaCampanha",
                entidadeId: String(map._id),
                acao: creating ? "CRIAR" : "ATUALIZAR",
                depois: { campaignId, action, revision: map.revision, ...(realUserId && realUserId !== actor ? { realUserId } : {}) },
            })
            try {
                await publishToChannels([campaignsUserChannel(actor)], CAMPAIGN_EVENTS.maps, { campaignId })
            } catch {
                logger.warn({ campaignId }, "Falha ao atualizar biblioteca de mapas")
            }
        }
        return result(await dto(map), changed && creating ? 201 : 200)
    } finally {
        if (staged && !committed) await discardAsset(String(staged._id))
    }
}
export const mapRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const { id: actor, realUserId } = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const path = (params as { path?: string[] }).path ?? []
    if (req.method === "POST" && path.length === 1 && path[0] === "videos") {
        const { _id } = await requireCampaignOwner(params.id, actor)
        return ok(await reserveVideo(String(_id), actor, await req.json().catch(() => null)), { status: 201, headers })
    }
    if (path.length > 4 || (path.length && !id.safeParse(path[0]).success)) throw missing()
    const reading = req.method === "GET",
        campaign = await (reading ? requireReadingOwner : requireCampaignOwner)(params.id, actor)
    return reading ? read(req, String(campaign._id), path, actor) : write(req, String(campaign._id), path, actor, realUserId)
})
