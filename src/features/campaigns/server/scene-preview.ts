import mongoose from "mongoose"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { withBasePath } from "@/lib/base-path"
import { CAMPAIGNS_PLAY_PERMISSION } from "../constants"
import { CampaignModel, MemberModel } from "../models"
import { Scenes } from "../models/scenes"
import { Tokens } from "../models/tokens"
import type { ScenePreviewDto } from "../scene-prep/dto"
import { previewSchema } from "../scene-prep/schema"
import { objectId } from "../scenes/schema"
import { resolveTokenOrder } from "../tokens/geometry"
import { shareGroups } from "../tokens/groups"
import { newToken } from "../tokens/schema"
import { normal } from "../vision/schema"
import { missing } from "./access"
import { loadBarriers, projectBarriers } from "./barrier-scenes"
import { userLabels } from "./dto"
import { reservedTokens } from "./encounters/reserved"
import { floorAt } from "./floors/access"
import { loadMaster } from "./materials/access"
import { snapshot } from "./maps"
import { privateHeaders } from "./table"
import { tokenAccess } from "./token-access"
import { prepared } from "./token-scenes"
import { knownDoor, projectScene } from "./vision-projection"

/**
 * `GET /api/campaigns/[id]/scenes/[sceneId]/preview` (DND-136): a cena em preparação como um jogador a veria, pela mesma projeção da
 * mesa. Só o mestre pede, e nada é gravado: nem visão, nem exploração, nem o ponto escolhido.
 */
const POINT = "0".repeat(24)

export const scenePreviewRoute = withRoute<{ id: string; sceneId: string }>(async ({ req, params }) => {
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const { campaignId } = await loadMaster(params.id, account.id)
    if (!objectId.safeParse(params.sceneId).success) throw missing()
    const parsed = previewSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams))
    if (!parsed.success) throw new DomainError(400, "Escolha um personagem ou um ponto do mapa.")
    const input = parsed.data
    const scope = { campaignId, sceneId: params.sceneId }

    const data = await mongoose.connection.transaction(
        async (session): Promise<ScenePreviewDto> => {
            const scene = await Scenes.findOne({ campaignId, _id: params.sceneId }).session(session).lean()
            if (!scene) throw missing()
            const { asset } = await snapshot(campaignId, scene.mapId, scene.mapVersionId, session)
            const [rows, barriers, members] = [
                await Tokens.find(scope).select("id live base draft").session(session).lean(),
                await loadBarriers(scope, session),
                await MemberModel.find({ campaignId, status: "joined", role: { $ne: "owner" } }).session(session).lean(),
            ]
            // Como a publicação: quem um encontro reserva só aparece quando o mestre o leva para a mesa.
            const reserved = await reservedTokens(campaignId, params.sceneId, session)
            const campaign = await CampaignModel.findById(campaignId).select("table").session(session).lean()
            const onTable = !!campaign && !!floorAt(campaign, params.sceneId)
            const list = rows.flatMap((row) => {
                const { value } = prepared(row)
                return value && !(reserved(value, !!row.live) && !(onTable && row.live)) ? [value] : []
            })
            const base = `/api/campaigns/${campaignId}/scenes/${params.sceneId}/tokens`
            const member = "memberId" in input ? input.memberId : POINT
            if (member !== POINT && !members.some((row) => String(row._id) === member)) throw missing()
            const access = await tokenAccess(campaignId, member, false, list, session, base, scene.revision)
            const graph = barriers.draft ?? barriers.live
            const point = "memberId" in input ? null : { ...newToken({ kind: "pseudo", name: "Ponto de teste" }, POINT, 1, { x: input.x, y: input.y }, 1), kind: "character" as const, characterId: POINT, sight: normal }
            const reach: typeof access = (token, viewer) => {
                const found = access(token, viewer)
                return token === point ? { ...found, public: true, missing: false, responsible: POINT } : found
            }
            // No ponto de teste, só ele enxerga: a visão compartilhada do grupo esconderia o que se quer conferir.
            const seen = point ? { ...graph, ambient: { ...(graph.ambient ?? { level: "bright" as const, color: "#ffffff", intensity: 1 }), shared: false } } : graph
            const vision = projectScene(point ? [...list, point] : list, reach, seen, scene.grid)(member)
            const file = (kind: "image" | "thumbnail") => withBasePath(`/api/campaigns/${campaignId}/maps/${scene.mapId}/versions/${scene.mapVersionId}/${kind}`)
            let next = 0
            const keys = new Map<string, string>()
            return {
                sceneId: params.sceneId,
                revision: scene.revision,
                name: scene.name,
                map: { width: asset.width, height: asset.height, grid: scene.grid, image: file("image"), thumbnail: file("thumbnail") },
                members: members.map((row) => ({ id: String(row._id), name: row.userId })),
                items: shareGroups(list.filter((token) => vision.ids.has(token.id)).sort(resolveTokenOrder).map((token) => access(token).view)),
                vision: {
                    shared: vision.ambient.shared,
                    empty: vision.empty,
                    scene: vision.scene((id) => keys.get(id) ?? keys.set(id, `s${next++}`).get(id)!),
                    walls: vision.walls(),
                    voids: vision.voids(),
                },
                doors: projectBarriers(graph, "", false).doors.filter((door) => knownDoor(vision, door)).map(({ a, b, open }) => ({ a, b, open })),
                exposure: asset.exposure ?? null,
            }
        },
        { readConcern: { level: "snapshot" } },
    )
    const labels = await userLabels(data.members.map((row) => row.name))
    data.members = data.members.map(({ id, name }) => ({ id, name: labels.get(name)?.name ?? "Jogador" }))
    return ok(data, { headers: privateHeaders })
})
