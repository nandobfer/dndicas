import mongoose from "mongoose"
import { createHash } from "node:crypto"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { recordAudit } from "@/lib/db"
import { Drawings, DrawingOps } from "../models/drawings"
import { TokenOps } from "../models/tokens"
import { Scenes } from "../models/scenes"
import { command, type Shape } from "../drawings/schema"
import { canEdit } from "../drawings/permissions"
import { missing, requireCampaignMember, requireActiveCampaign } from "./access"
import { privateHeaders } from "./table"
import { notify } from "./tool-realtime"
const conflict = () => new DomainError(409, "A mesa ou o desenho mudou. Confira antes de editar novamente.")
export const drawings = withRoute<{ id: string }>(async ({ req, params }) => {
    return drawingService(params, req, await requirePermissionActor("campaigns.play"))
})
import { invalidateRooms } from "@/features/hocuspocus/server/lifecycle"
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
    const campaignId = String((await requireCampaignMember(params.id, actor)).campaign._id)
    const result = await mongoose.connection.transaction(
        async (session) => {
            const { campaign, member } = await requireCampaignMember(campaignId, actor, session)
            requireActiveCampaign(campaign.status)
            if (accessVersion && String(campaign.accessVersion) !== accessVersion) throw conflict()
            const sceneId = campaign.table?.activeScene?.sceneId,
                version = campaign.table?.version
            if (!sceneId || !version) throw missing()
            const scope = { campaignId, sceneId },
                scene = await Scenes.findOne({ campaignId, _id: sceneId }).session(session)
            if (!scene) throw missing()
            const revision = scene.drawingRevision ?? 0
            if (!cmd || !operation) {
                const rows = await Drawings.find(scope).sort({ _id: 1 }).session(session).lean()
                return {
                    sceneId,
                    accessVersion: campaign.accessVersion,
                    board: {
                        version,
                        revision,
                        items: rows.map(({ _id, author, revision, shape }) => ({
                            id: String(_id),
                            author,
                            revision,
                            shape,
                        })),
                    },
                }
            }
            if (String(version) !== req.headers.get("If-Match")) throw conflict()
            const signature = createHash("sha256")
                .update(JSON.stringify([actor, realUserId, scope, version, cmd, ...(accessVersion ? [accessVersion] : [])]))
                .digest("hex")
            if (await TokenOps.exists({ campaignId, operation }).session(session)) throw conflict()
            const old = await DrawingOps.findOne({ campaignId, operation }).session(session)
            if (old) {
                if (old.signature !== signature) throw conflict()
                return { revision: old.revision }
            }
            const author = String(member._id),
                owner = member.role === "owner" && campaign.ownerId === actor,
                next = revision + 1
            const forbidden = () => new DomainError(403, "Você não pode alterar desenhos de outra pessoa.")
            campaign.revision++
            await campaign.save({ session, timestamps: false })
            let item: { id: string; author: string; revision: number; shape: Shape } | undefined
            if (cmd.action === "clear") {
                if (cmd.all && !owner) throw forbidden()
                if (cmd.revision !== revision) throw conflict()
                await Drawings.deleteMany({ ...scope, ...(cmd.all ? {} : { author }) }, { session })
            } else if (cmd.action === "create") {
                if ((await Drawings.countDocuments(scope).session(session)) >= 500)
                    throw new DomainError(400, "Limite de 500 desenhos por cena atingido.")
                const doc = await new Drawings({
                    ...scope,
                    author,
                    revision: next,
                    shape: cmd.shape,
                }).save({ session })
                item = {
                    id: String(doc._id),
                    author,
                    revision: next,
                    shape: cmd.shape,
                }
            } else {
                const row = await Drawings.findOne({ ...scope, _id: cmd.id }).session(session)
                if (!row || row.revision !== cmd.revision) throw conflict()
                if (!canEdit(row, author, owner)) throw forbidden()
                if (cmd.action === "delete") await row.deleteOne({ session })
                else {
                    row.shape = cmd.shape
                    row.revision = next
                    await row.save({ session })
                    item = {
                        id: String(row._id),
                        author: row.author,
                        revision: next,
                        shape: cmd.shape,
                    }
                }
            }
            scene.drawingRevision = next
            await scene.save({ session, timestamps: false })
            await new DrawingOps({
                ...scope,
                operation,
                signature,
                actor,
                realUserId,
                version,
                accessVersion: campaign.accessVersion,
                revision: next,
            }).save({ session })
            return {
                revision: next,
                item,
                change: {
                    sceneId,
                    action: cmd.action,
                    all: cmd.action === "clear" && cmd.all,
                    target: "id" in cmd ? cmd.id : undefined,
                },
            }
        },
        { readConcern: { level: "snapshot" } },
    )
    if (result.board) {
        const latest = live ? { id: actor, realUserId } : await requirePermissionActor("campaigns.play")
        if (latest.id !== actor || latest.realUserId !== realUserId) throw missing()
        const { campaign } = await requireCampaignMember(campaignId, actor)
        requireActiveCampaign(campaign.status)
        if (
            campaign.accessVersion !== result.accessVersion ||
            campaign.table?.version !== result.board.version ||
            campaign.table.activeScene?.sceneId !== result.sceneId
        )
            throw conflict()
        return ok(result.board, { headers: privateHeaders })
    }
    let synced = true
    if (result.change) {
        if (!live) invalidateRooms(campaignId)
        await recordAudit({
            userId: actor,
            entidade: "DesenhoCena",
            entidadeId: result.change.sceneId,
            acao: "ATUALIZAR",
            depois: {
                campaignId,
                realUserId,
                ...result.change,
                revision: result.revision,
            },
        })
        synced = live || (await notify(campaignId))
    }
    return ok({ revision: result.revision, synced, item: result.item, repeated: result.change ? undefined : true }, { headers: privateHeaders })
}
