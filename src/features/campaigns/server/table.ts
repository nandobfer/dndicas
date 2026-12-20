import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { withBasePath } from "@/lib/base-path"
import { CAMPAIGNS_PLAY_PERMISSION } from "../constants"
import { gridSchema } from "../maps/schema"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { snapshot } from "./maps"
import { readAsset } from "./map-assets"
import mongoose from "mongoose"
import { readVision } from "./vision-projection"
import { pixels, protectedImage } from "./vision-assets"
import { z } from "zod"
import { loadBarriers } from "./barrier-scenes"
import { MemberModel } from "../models"

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
async function current(id: string) {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const { campaign, member } = await requireCampaignMember(id, actor.id)
    requireActiveCampaign(campaign.status)
    return {
        actor: actor.id,
        real: actor.realUserId,
        owner: actor.id === campaign.ownerId && member.role === "owner",
        member: String(member._id),
        sequence: campaign.revision,
        access: campaign.accessVersion,
        id: String(campaign._id),
        version: campaign.table?.version ?? 0,
        scene: campaign.table?.activeScene,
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
    keys: z
        .string()
        .max(200)
        .regex(/^\d{1,4}:\d{1,4}(,\d{1,4}:\d{1,4}){0,15}$/)
        .optional(),
})
export const explorationRoute = withRoute<{ id: string }>(async ({ params, req }) => {
    const before = await current(params.id),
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
    const after = await current(id)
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
    const { id, actor, scene, version } = await current(params.id)
    if (!scene) return ok({ version, activeScene: null }, { headers: privateHeaders })
    const { asset } = await snapshot(id, scene.mapId, scene.mapVersionId)
    const latest = await current(id)
    if (latest.actor !== actor || latest.version !== version) throw new DomainError(409, "A mesa mudou. Atualize a cena.")
    return ok(
        {
            version,
            activeScene: {
                id: scene.sceneId,
                name: scene.name,
                grid: gridSchema.parse(scene.grid),
                width: asset.width,
                height: asset.height,
                imageRevision: scene.imageRevision,
                image: withBasePath(`/api/campaigns/${id}/table/image/${version}`),
            },
        },
        { headers: privateHeaders },
    )
})
export const imageRoute = withRoute<{ id: string; version: string }>(async ({ params }) => {
    const { id, actor, scene, version, real, owner, member, sequence, access } = await current(params.id)
    if (!scene || params.version !== String(version)) throw missing()
    const { asset } = await snapshot(id, scene.mapId, scene.mapVersionId)
    if (!owner) {
        const view = await mongoose.connection.transaction(async (session) =>
            (await readVision({ campaignId: id, sceneId: scene.sceneId }, scene.grid, session))(member),
        )
        const data = await protectedImage(
            await pixels(asset.storageKey, async () => {
                if ((await current(id)).member !== member) throw missing()
            }),
            view,
        )
        const latest = await current(id)
        if (
            latest.sequence !== sequence ||
            latest.access !== access ||
            latest.member !== member ||
            latest.real !== real ||
            latest.actor !== actor ||
            latest.version !== version
        )
            throw missing()
        return new Response(new Uint8Array(data), { headers: { ...privateHeaders, "Content-Type": "image/png" } })
    }
    const body = await readAsset(asset.storageKey)
    try {
        const latest = await current(id)
        if (!latest.owner || latest.real !== real || latest.actor !== actor || latest.version !== version) throw missing()
        return new Response(body, { headers: { ...privateHeaders, "Content-Type": asset.mimeType } })
    } catch (error) {
        await body.cancel().catch(() => undefined)
        throw error
    }
})
