import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { withBasePath } from "@/lib/base-path"
import { CAMPAIGNS_PLAY_PERMISSION } from "../constants"
import { gridSchema } from "../maps/schema"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { snapshot } from "./maps"
import { readAsset } from "./map-assets"

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
async function current(id: string) {
    const actor = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const { campaign } = await requireCampaignMember(id, actor.id)
    requireActiveCampaign(campaign.status)
    return { actor: actor.id, id: String(campaign._id), version: campaign.table?.version ?? 0, scene: campaign.table?.activeScene }
}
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
    const { id, actor, scene, version } = await current(params.id)
    if (!scene || params.version !== String(version)) throw missing()
    const { asset } = await snapshot(id, scene.mapId, scene.mapVersionId)
    const body = await readAsset(asset.storageKey)
    try {
        const latest = await current(id)
        if (latest.actor !== actor || latest.version !== version) throw missing()
        return new Response(body, { headers: { ...privateHeaders, "Content-Type": asset.mimeType } })
    } catch (error) {
        await body.cancel().catch(() => undefined)
        throw error
    }
})
