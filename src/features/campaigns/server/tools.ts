import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import mongoose from "mongoose"
import { CampaignModel, MemberModel } from "../models"
import { focusBody, gestureBody } from "../tools/schema"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { privateHeaders } from "./table"
import { current, focusCommand, notify, publishFocus, reserve, update } from "./tool-realtime"

const reject = () => new DomainError(409, "Atualize a mesa antes de usar as ferramentas.")
const bad = () => new DomainError(400, "Confira o gesto da ferramenta.")
export const tools = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requirePermissionActor("campaigns.play"),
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
    requireActiveCampaign(campaign.status)
    const campaignId = String(campaign._id),
        table = campaign.table,
        version = table?.version,
        sceneId = table?.activeScene?.sceneId,
        accessVersion = campaign.accessVersion
    if (!sceneId || !version) throw missing()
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
        const { requireAccess, resolveAccess, requirePermissions } = await import("@/features/perfix/server/access")
        const effective = await requireAccess("campaigns.play")
        if (effective.userId !== actor.id || effective.realUserId !== actor.realUserId) throw missing()
        const publication = {
            _id: campaignId,
            status: "active" as const,
            accessVersion,
            "table.version": version,
            "table.activeScene.sceneId": sceneId,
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
                if (!sender || (focus && (sender.userId !== campaign.ownerId || sender.role !== "owner"))) return false
                return MemberModel.exists({
                    _id: member._id,
                    campaignId,
                    userId: actor.id,
                    status: "joined",
                }).session(session)
            },
            { readConcern: { level: "snapshot" } },
        )
        if (!authorized || !(await CampaignModel.exists(publication).read("primary"))) return reply(null)
        return reply(read() ?? null)
    }
    if (String(version) !== req.headers.get("If-Match") || String(accessVersion) !== req.headers.get("X-Access-Version")) throw reject()
    if (focus) {
        const owner = campaign.ownerId === actor.id && member.role === "owner"
        if (!owner) throw new DomainError(403, "Somente o mestre pode chamar a atenção da mesa.")
        const { at } = body as z.infer<typeof focusBody>
        if (at.x < 0 || at.y < 0 || at.x > 1e8 || at.y > 1e8) throw bad()
        const result = publishFocus(ctx, at),
            synced = await notify(campaignId, result.signal)
        return reply({ commandId: result.commandId, synced })
    }
    const input = body as z.infer<typeof gestureBody>
    if (!("sequence" in input)) {
        const result = reserve(ctx)
        if ("rejected" in result) throw new DomainError(429, "Muitos gestos simultâneos. Tente novamente.")
        return reply(result)
    }
    const result = update(ctx, input.session, input.sequence, input.visual)
    if ("rejected" in result) return reply({ synced: false, rejected: result.rejected })
    return reply({ synced: await notify(campaignId, result.signal) })
})
