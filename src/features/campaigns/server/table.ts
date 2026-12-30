import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { withBasePath } from "@/lib/base-path"
import { CAMPAIGNS_PLAY_PERMISSION } from "../constants"
import { gridSchema } from "../maps/schema"
import { objectId } from "../scenes/schema"
import { missing, requireCampaignMember } from "./access"
import { multi, requireFloor, sequenceOf, wantedScene } from "./floors/access"
import { snapshot, videoOf } from "./maps"
import { readAsset } from "./map-assets"
import { expectedMap, outdated, sameMap, withKey } from "./map-cache"
import { z } from "zod"
import { loadBarriers } from "./barrier-scenes"
import { MemberModel } from "../models"
import { requirePlayable } from "./adventures/playable"

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
async function current(id: string, wanted?: string | null) {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const { campaign, member } = await requireCampaignMember(id, actor.id)
    requirePlayable(campaign)
    const scene = campaign.table?.activeScene ? await requireFloor(campaign, member, wanted) : undefined
    return {
        actor: actor.id,
        real: actor.realUserId,
        owner: actor.id === campaign.ownerId && member.role === "owner",
        member: String(member._id),
        sequence: scene ? sequenceOf(campaign, scene.sceneId) : campaign.revision,
        access: campaign.accessVersion,
        id: String(campaign._id),
        version: campaign.table?.version ?? 0,
        scene,
        multi: multi(campaign),
        unit: campaign.table?.unit ?? "m",
    }
}
const query = z.strictObject({
    version: z.coerce.number().int(),
    as: z
        .string()
        .regex(/^[a-f0-9]{24}$/)
        .optional(),
    scope: z.string().length(64).optional(),
    scale: z.enum(["1", "2", "4"]).optional(),
    scene: objectId.optional(),
    keys: z
        .string()
        .max(200)
        .regex(/^\d{1,4}:\d{1,4}(,\d{1,4}:\d{1,4}){0,15}$/)
        .optional(),
})
export const explorationRoute = withRoute<{ id: string }>(async ({ params, req }) => {
    const before = await current(params.id, wantedScene(req)),
        { id, scene, version, access, member, owner } = before
    const input = query.safeParse(Object.fromEntries(new URL(req.url).searchParams)).data
    if (!input || !scene || version !== input.version || owner !== !!input.as) throw missing()
    if (input.as && !(await MemberModel.exists({ _id: input.as, campaignId: id, status: "joined", role: "player" }))) throw missing()
    const scope = { campaignId: id, sceneId: scene.sceneId },
        ambient = (await loadBarriers(scope)).live.ambient
    if (!ambient?.persistent && !ambient?.manualFog) throw missing()
    const keys = input.keys?.split(",")
    const { memoryFor } = await import("./exploration")
    const memory = await memoryFor(scope, scene, ambient, input.as ?? member, version, access, undefined, keys)
    if (keys && (input.scope !== memory.manifest.scope || keys.some((k) => !memory.manifest.parts[k]))) throw missing()
    const data = keys
        ? await (await import("./exploration-assets")).remembered(memory, ambient, keys, Number(input.scale ?? 1))
        : memory.manifest
    const after = await current(id, scene.sceneId)
    if (
        after.sequence !== before.sequence ||
        after.version !== version ||
        after.access !== access ||
        after.owner !== owner ||
        after.scene?.sceneId !== scene.sceneId ||
        after.member !== member ||
        after.real !== before.real ||
        after.actor !== before.actor
    )
        throw missing()
    return ok(data, { headers: privateHeaders })
})
export const tableRoute = withRoute<{ id: string }>(async ({ params }) => {
    const { id, actor, scene, version, multi, unit } = await current(params.id)
    if (!scene) return ok({ version, activeScene: null }, { headers: privateHeaders })
    const { asset } = await snapshot(id, scene.mapId, scene.mapVersionId)
    const latest = await current(id)
    if (latest.actor !== actor || latest.version !== version || latest.scene?.sceneId !== scene.sceneId) throw new DomainError(409, "A mesa mudou. Atualize a cena.")
    // A cena no endereço separa os arquivos de cada andar; a mesa de uma cena mantém o endereço de sempre.
    const file = (kind: MapKind) =>
        withBasePath(`/api/campaigns/${id}/table/${kind}/${version}${multi ? `?scene=${scene.sceneId}` : ""}`)
    return ok(
        {
            version,
            activeScene: {
                id: scene.sceneId,
                name: scene.name ?? "",
                grid: gridSchema.parse(scene.grid),
                width: asset.width,
                height: asset.height,
                imageRevision: scene.imageRevision,
                image: file("image"),
                ...(asset.thumbnailKey ? { thumbnail: file("thumbnail") } : {}),
                ...videoOf(asset, file("video")),
                // Só a mesa com mais de um andar leva o nome e a elevação do andar.
                ...(multi ? { floor: { name: scene.label ?? scene.name ?? "", elevation: scene.elevation ?? 0, unit } } : {}),
            },
        },
        { headers: privateHeaders },
    )
})
/**
 * O arquivo do mapa vai inteiro para quem está na mesa; a luz é aplicada no navegador (decisão do dono, DND-107).
 * O navegador guarda a cópia, mas confere o acesso a cada uso: sem acesso, nem o 304 sai.
 */
const mapHeaders = (assetId: string) => ({
    "Cache-Control": "private, no-cache",
    ETag: `"${assetId}"`,
    "X-Content-Type-Options": "nosniff",
    Vary: "Cookie",
})
type MapFile = { params: { id: string; version: string }; req: Request }
type MapKind = "image" | "video" | "thumbnail"
/** Cada arquivo do mapa tem o próprio `ETag`: a miniatura guardada nunca responde pelo original. */
const marks: Record<MapKind, string> = { image: "", video: "-v", thumbnail: "-t" }
function fileOf({ storageKey, mimeType, thumbnailKey, video }: Awaited<ReturnType<typeof snapshot>>["asset"], kind: MapKind) {
    if (kind === "video") return video && { key: video.key, type: video.type }
    if (kind === "thumbnail") return thumbnailKey ? { key: thumbnailKey, type: "image/webp" } : undefined
    return { key: storageKey, type: mimeType }
}
async function serveMap({ params, req }: MapFile, kind: MapKind) {
    const expected = expectedMap(req),
        // Para o aplicativo, 404 é perda de acesso. O que mudou na mesa sai diferente.
        gone = () => (expected ? outdated() : missing())
    const before = await current(params.id, wantedScene(req)),
        { id, scene, version } = before
    if (!scene || params.version !== String(version) || (expected && !sameMap(expected, scene))) throw gone()
    const { asset } = await snapshot(id, scene.mapId, scene.mapVersionId)
    const file = fileOf(asset, kind)
    if (!file) throw gone()
    const mark = `${asset._id}${marks[kind]}`,
        headers = mapHeaders(mark)
    /** O acesso pode ter mudado enquanto o arquivo era localizado: nem o arquivo nem o 304 saem sem esta conferência. */
    async function confirm() {
        const latest = await current(id, scene!.sceneId)
        if (
            latest.access !== before.access ||
            latest.member !== before.member ||
            latest.owner !== before.owner ||
            latest.real !== before.real ||
            latest.actor !== before.actor ||
            latest.version !== version ||
            latest.scene?.imageRevision !== scene!.imageRevision
        )
            throw gone()
        return expected ? withKey(headers, latest, scene!.sceneId, mark) : headers
    }
    if (req.headers.get("if-none-match") === headers.ETag) return new Response(null, { status: 304, headers: await confirm() })
    const body = await readAsset(file.key)
    try {
        return new Response(body, { headers: { ...(await confirm()), "Content-Type": file.type } })
    } catch (error) {
        await body.cancel().catch(() => undefined)
        throw error
    }
}
export const imageRoute = withRoute<{ id: string; version: string }>((context) => serveMap(context, "image"))
export const thumbnailRoute = withRoute<{ id: string; version: string }>((context) => serveMap(context, "thumbnail"))
export const videoRoute = withRoute<{ id: string; version: string }>((context) => serveMap(context, "video"))
