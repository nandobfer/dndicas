import { z } from "zod"
import { readVision, visibleVisual } from "./vision-projection"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import mongoose from "mongoose"
import { CampaignModel, MemberModel } from "../models"
import { focusBody, gestureBody } from "../tools/schema"
import { missing, requireCampaignMember } from "./access"
import { requireFloor, sequenceOf, unchanged, wantedScene } from "./floors/access"
import { privateHeaders } from "./table"
import { current, focusCommand, frameSender, notify, publishFocus, reserve, update } from "./tool-realtime"
import { requirePlayable } from "./adventures/playable"

const reject = () => new DomainError(409, "Atualize a mesa antes de usar as ferramentas.")
const bad = () => new DomainError(400, "Confira o gesto da ferramenta.")
export const tools = withRoute<{ id: string }>(async ({ req, params }) => {
    const { requireAccess, resolveAccess, requirePermissions } = await import("@/features/perfix/server/access")
    const initial = await requireAccess("campaigns.play"),
        actor = { id: initial.userId, realUserId: initial.realUserId },
        write = req.method === "POST",
        path = (params as { path?: string[] }).path ?? [],
        [kind, target] = path,
        focus = kind === "focus"
    if (
        (write && path.length !== 1) ||
        (!write && (path.length !== 2 || !target || (focus ? !z.uuid().safeParse(target).success : !/^[a-f\d]{24}$/.test(target))))
    )
        throw missing()
    if (kind !== "gestures" && !focus) throw missing()
    const body = write ? (focus ? focusBody : gestureBody).safeParse(await req.json().catch(() => null)).data : undefined
    if (write && !body) throw bad()
    const { campaign, member } = await requireCampaignMember(params.id, actor.id)
    requirePlayable(campaign)
    const campaignId = String(campaign._id),
        table = campaign.table,
        version = table?.version,
        accessVersion = campaign.accessVersion
    if (!version) throw missing()
    const { sceneId, grid } = await requireFloor(campaign, member, wantedScene(req))
    const ctx = {
        campaignId,
        version,
        sceneId,
        accessVersion,
        memberId: String(member._id),
    }
    const reply = (data: unknown) => ok(data, { headers: privateHeaders })
    if (!write) {
        const read = () => (focus ? focusCommand(target!, ctx) : current({ ...ctx, memberId: target! }))
        const frame = read()
        if (!frame) return reply(null)
        const origin = frameSender(frame)
        if (!origin) return reply(null)
        const effective = await requireAccess("campaigns.play")
        if (effective.userId !== actor.id || effective.realUserId !== actor.realUserId) throw missing()
        const publication = {
            _id: campaignId,
            status: "active" as const,
            accessVersion,
            "table.version": version,
        }
        const authorized = await mongoose.connection.transaction(
            async (session) => {
                const access = await resolveAccess(effective.realUserId, effective.viewAsHeader, session)
                requirePermissions(access, "campaigns.play")
                if (access.userId !== actor.id || access.realUserId !== actor.realUserId) throw missing()
                const sender = await MemberModel.findOne({
                    _id: frame.memberId,
                    campaignId,
                    status: "joined",
                })
                    .session(session)
                    .lean()
                if (!sender || (focus && (sender.userId !== campaign.ownerId || sender.role !== "owner"))) return null
                const recipient = await MemberModel.exists({
                    _id: member._id,
                    campaignId,
                    userId: actor.id,
                    status: "joined",
                }).session(session)
                if (recipient) await requireFloor(campaign, member, sceneId, session)
                return recipient ? sender.userId : null
            },
            { readConcern: { level: "snapshot" } },
        )
        if (!authorized || !(await CampaignModel.exists(publication).read("primary"))) return reply(null)
        // Uma revogação no Perfix não altera a versão da campanha nem o snapshot acima.
        try {
            const sender = await resolveAccess(origin.realUserId, origin.viewAsHeader)
            if (sender.userId !== authorized || sender.realUserId !== origin.realUserId) return reply(null)
            requirePermissions(sender, "campaigns.play")
        } catch (error) {
            if (error instanceof DomainError && [401, 403].includes(error.status)) return reply(null)
            throw error
        }
        // Um movimento mais recente pode chegar durante a consulta de permissões.
        const latest = read(),
            source = latest && frameSender(latest)
        if (
            !source ||
            latest?.memberId !== frame.memberId ||
            source.realUserId !== origin.realUserId ||
            source.viewAsHeader !== origin.viewAsHeader
        )
            return reply(null)
        if (member.role !== "owner" || campaign.ownerId !== actor.id) {
            const view = await mongoose.connection.transaction(async (session) =>
                (await readVision({ campaignId, sceneId }, grid, session))(ctx.memberId),
            )
            if (!("point" in latest ? view.sees(latest.point) : visibleVisual(view, latest.visual))) return reply(null)
            if (!(await unchanged(publication, sceneId, sequenceOf(campaign, sceneId)))) return reply(null)
        }
        return reply(latest)
    }
    if (String(version) !== req.headers.get("If-Match") || String(accessVersion) !== req.headers.get("X-Access-Version")) throw reject()
    const origin = { realUserId: initial.realUserId, viewAsHeader: initial.viewAsHeader }
    if (focus) {
        const owner = campaign.ownerId === actor.id && member.role === "owner"
        if (!owner) throw new DomainError(403, "Somente o mestre pode chamar a atenção da mesa.")
        const { at } = body as z.infer<typeof focusBody>
        if (at.x < 0 || at.y < 0 || at.x > 1e8 || at.y > 1e8) throw bad()
        const result = publishFocus(ctx, at, Date.now(), origin),
            synced = await notify(campaignId, result.signal)
        return reply({ commandId: result.commandId, synced })
    }
    const input = body as z.infer<typeof gestureBody>
    if (!("sequence" in input)) {
        const result = reserve(ctx, input.previous, input.requestId, input.retry, input.order)
        if (result.rejected === "superseded") return reply(result)
        if ("rejected" in result) throw new DomainError(429, "Muitos gestos simultâneos. Tente novamente.")
        return reply(result)
    }
    const result = update(ctx, input.session, input.sequence, input.visual, Date.now(), origin)
    if ("rejected" in result) return reply({ synced: false, rejected: result.rejected })
    return reply({ synced: await notify(campaignId, result.signal) })
})
