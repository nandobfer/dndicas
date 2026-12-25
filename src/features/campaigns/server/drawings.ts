import mongoose from "mongoose"
import { readVision, visibleShape } from "./vision-projection"
import { commitTable } from "./table-commands"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"

import { Drawings } from "../models/drawings"

import { Scenes } from "../models/scenes"
import { command } from "../drawings/schema"

import { missing, requireCampaignMember } from "./access"
import { requireFloor, sequenceOf } from "./floors/access"
import { privateHeaders } from "./table"
import { requirePlayable } from "./adventures/playable"
import { measureResend } from "./telemetry"

const conflict = () => new DomainError(409, "A mesa ou o desenho mudou. Confira antes de editar novamente.")
export const drawings = withRoute<{ id: string }>(({ req, params }) => measureResend(req, params.id, async () => drawingService(params, req, await requirePermissionActor("campaigns.play"))))

export async function drawingService(
    params: { id: string; path?: string[] },
    req: Pick<Request, "headers" | "method" | "json">,
    { id: actor, realUserId }: { id: string; realUserId?: string },
    live = false,
) {
    const accessVersion = req.headers.get("X-Access-Version")
    const path = (params as { path?: string[] }).path ?? [],
        write = req.method === "POST"
    if (write ? path.length !== 1 || path[0] !== "commands" : path.length) throw missing()
    const cmd = write ? command.safeParse(await req.json().catch(() => null)).data : undefined
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    if (write && (!cmd || !operation)) throw new DomainError(400, "Confira o desenho e seus limites.")
    if (cmd) return commitTable(params.id, req.headers, { id: actor, realUserId }, { kind: "drawings", cmd }, live)
    const campaignId = String((await requireCampaignMember(params.id, actor)).campaign._id)
    const result = await mongoose.connection.transaction(
        async (session) => {
            const { campaign, member } = await requireCampaignMember(campaignId, actor, session)
            requirePlayable(campaign)
            if (accessVersion && String(campaign.accessVersion) !== accessVersion) throw conflict()
            const version = campaign.table?.version
            if (!version) throw missing()
            const { sceneId, grid } = await requireFloor(campaign, member, req.headers.get("X-Scene"), session)
            const scope = { campaignId, sceneId },
                scene = await Scenes.findOne({ campaignId, _id: sceneId }).session(session)
            if (!scene) throw missing()
            const revision = scene.drawingRevision ?? 0
            {
                const rows = await Drawings.find(scope).sort({ _id: 1 }).session(session).lean()
                const vision =
                    live || (member.role === "owner" && campaign.ownerId === actor)
                        ? null
                        : (await readVision(scope, grid, session))(String(member._id))
                return {
                    sceneId,
                    accessVersion: campaign.accessVersion,
                    board: {
                        version,
                        revision,
                        sequence: sequenceOf(campaign, sceneId),
                        items: rows
                            .filter((r) => !vision || visibleShape(vision, r.shape))
                            .map(({ _id, author, authorName, revision, shape }) => ({
                                id: String(_id),
                                author,
                                ...(authorName ? { authorName } : {}),
                                revision,
                                shape,
                            })),
                    },
                }
            }
        },
        { readConcern: { level: "snapshot" } },
    )
    {
        const latest = live ? { id: actor, realUserId } : await requirePermissionActor("campaigns.play")
        if (latest.id !== actor || latest.realUserId !== realUserId) throw missing()
        const { campaign, member } = await requireCampaignMember(campaignId, actor)
        requirePlayable(campaign)
        if (
            campaign.accessVersion !== result.accessVersion ||
            campaign.table?.version !== result.board.version ||
            sequenceOf(campaign, result.sceneId) !== result.board.sequence
        )
            throw conflict()
        await requireFloor(campaign, member, result.sceneId)
        return ok(result.board, { headers: privateHeaders })
    }
}
