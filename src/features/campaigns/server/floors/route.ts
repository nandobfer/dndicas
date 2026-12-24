import mongoose from "mongoose"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { transitionInput, type FloorState, type TransitionView } from "../../floors/schema"
import { MemberModel } from "../../models"
import { FloorSeats, Transitions, type TransitionRow } from "../../models/floors"
import { objectId } from "../../scenes/schema"
import { missing, requireCampaignMember } from "../access"
import { privateHeaders } from "../table"
import { moved, multi, seating, type Floor } from "./access"
import { announceChoice, notifyFloors } from "./realtime"
import { transition } from "./transitions"
import { requirePlayable } from "../adventures/playable"

/** Trocas recentes oferecidas em "Trazer de volta". */
const RECENT = 10

const viewOf = (row: Pick<TransitionRow, "operation" | "status" | "memberId" | "tokens" | "passage" | "from" | "to" | "createdAt">, owner: boolean): TransitionView => ({
    operation: row.operation,
    status: row.status,
    memberId: row.memberId,
    tokens: row.tokens.map((t) => t.name),
    ...(row.passage ? { passage: row.passage } : {}),
    // O jogador pede pela passagem: para onde ela leva só aparece quando ele chega.
    ...(owner ? { from: row.from, to: row.to } : {}),
    createdAt: row.createdAt.toISOString(),
})
const infoOf = (f: Floor) => ({ id: f.sceneId, name: f.label ?? f.name ?? "", elevation: f.elevation ?? 0 })

async function state(id: string, actor: string): Promise<FloorState | null> {
    const { campaign, member } = await requireCampaignMember(id, actor)
    requirePlayable(campaign)
    if (!multi(campaign)) return null
    const seat = (await seating(campaign, member))!,
        campaignId = String(campaign._id),
        version = campaign.table!.version!,
        owner = member.role === "owner" && campaign.ownerId === actor
    const base = { version, unit: campaign.table!.unit ?? ("m" as const), current: seat.current.sceneId }
    const pending = { campaignId, version, status: "pending" as const },
        find = (filter: object) => Transitions.find(filter).sort({ createdAt: -1 }).lean<TransitionRow[]>()
    if (!owner)
        return {
            ...base,
            floors: seat.options.map(infoOf),
            requests: (await find({ ...pending, memberId: String(member._id) })).map((r) => viewOf(r, false)),
        }
    const members = await MemberModel.find({ campaignId, status: "joined", role: { $ne: "owner" } }).lean(),
        seats = await Promise.all(members.map((m) => seating(campaign, m as never)))
    return {
        ...base,
        floors: seat.options.map((f) => ({
            ...infoOf(f),
            members: members.filter((_, i) => seats[i]?.current.sceneId === f.sceneId).map((m) => String(m._id)),
        })),
        requests: (await find(pending)).map((r) => viewOf(r, true)),
        recent: (await find({ campaignId, version, status: "done" }).then((rows) => rows.slice(0, RECENT))).map((r) => viewOf(r, true)),
    }
}
/** GET: situação do participante. POST: andar que ele quer ver, entre os que pode abrir. */
export const floorRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const { id: actor } = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    if (req.method === "POST") {
        const input = z.strictObject({ sceneId: objectId }).safeParse(await req.json().catch(() => null)).data
        if (!input) throw new DomainError(400, "Escolha um andar.")
        const { campaignId, ownerId, memberId } = await mongoose.connection.transaction(async (session) => {
            const { campaign, member } = await requireCampaignMember(params.id, actor, session)
            requirePlayable(campaign)
            if (!multi(campaign)) throw missing()
            if (!(await seating(campaign, member, session))!.options.some((f) => f.sceneId === input.sceneId)) throw moved()
            const campaignId = String(campaign._id),
                memberId = String(member._id)
            await FloorSeats.updateOne(
                { campaignId, memberId },
                { $set: { sceneId: input.sceneId } },
                { session, upsert: true },
            )
            return { campaignId, ownerId: campaign.ownerId, memberId }
        })
        // O mestre pode manter outra aba em qualquer andar: só o jogador perde o anterior.
        if (actor !== ownerId) announceChoice(campaignId, memberId, input.sceneId)
        await notifyFloors(campaignId, [actor, ownerId])
    }
    return ok(await state(params.id, actor), { headers: privateHeaders })
})
export const transitionRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const { id, realUserId } = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const input = transitionInput.safeParse(await req.json().catch(() => null)).data,
        version = Number(req.headers.get("If-Match"))
    if (!input || !Number.isSafeInteger(version) || version < 1) throw new DomainError(400, "Confira os dados e tente novamente.")
    const scope = { version, accessVersion: req.headers.get("X-Access-Version"), sceneId: req.headers.get("X-Scene") }
    return ok(await transition(params.id, { id, realUserId }, scope, input), { headers: privateHeaders })
})
