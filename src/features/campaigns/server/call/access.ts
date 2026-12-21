import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { requireAccess } from "@/features/perfix/server/access"
import { config } from "@/features/livekit/server/config"
import { campaignRoom, issue, opaque } from "@/features/livekit/server/tokens"
import { admissions } from "@/features/livekit/server/recovery"
import { withGate } from "@/features/livekit/server/rotation"
import { scheduleRecordings } from "@/features/livekit/server/events"
import { MemberModel } from "../../models"
import { requireActiveCampaign, requireCampaignMember } from "../access"
import type { CampaignCallAccess } from "@/features/livekit/types"

const attempts = new Map<string, number[]>()
export const admissionKey = (room: string, prefix: string, canonical: string, memberId: string) =>
    opaque(room, opaque(prefix, canonical, memberId))
async function participantMap(prefix: string, canonical: string, version: number) {
    const ids = await MemberModel.distinct("_id", { campaignId: canonical, status: "joined" })
    const room = campaignRoom(prefix, canonical, version)
    const members = new Map(ids.map((mid) => [admissionKey(room, prefix, canonical, String(mid)), String(mid)]))
    const rows = await admissions()
        .find({ _id: { $in: [...members.keys()] }, closing: false }, { projection: { identity: 1 } })
        .toArray()
    return rows.map((row) => ({ memberId: members.get(row._id)!, identity: row.identity }))
}
export async function roster(id: string, user: string) {
    const { campaign } = await requireCampaignMember(id, user)
    requireActiveCampaign(campaign.status)
    const canonical = String(campaign._id),
        { prefix } = await config()
    const participants = await participantMap(prefix, canonical, campaign.accessVersion)
    const latest = await requireCampaignMember(canonical, user)
    requireActiveCampaign(latest.campaign.status)
    if (latest.campaign.accessVersion !== campaign.accessVersion) throw new DomainError(409, "Atualize a campanha.")
    return participants
}
export async function admit(
    id: string,
    user: string,
    sessionVersion: number,
    expires: number,
    version: number,
): Promise<CampaignCallAccess> {
    const { campaign, member } = await requireCampaignMember(id, user)
    requireActiveCampaign(campaign.status)
    const canonical = String(campaign._id)
    const stale = () => new DomainError(409, "Atualize a campanha para entrar na chamada.", "STALE_CALL")
    if (campaign.accessVersion !== version) throw stale()
    const now = Date.now()
    for (const [key, list] of attempts) if (list[list.length - 1] < now - 60000) attempts.delete(key)
    const recent = (attempts.get(user) ?? []).filter((t) => t > now - 60000)
    if (recent.length >= 10) throw new DomainError(429, "Aguarde um minuto para tentar novamente.")
    attempts.set(user, [...recent, now])
    return withGate(false, async () => {
        const c = await config()
        const room = campaignRoom(c.prefix, canonical, version)
        const binding = opaque(c.prefix, canonical, String(member._id))
        const _id = opaque(room, binding)
        const previous = await admissions().findOne({ _id }, { projection: { identity: 1 } })
        // As abas dividem a geração ativa. Após uma expulsão, nunca reutilize o alvo do SFU.
        let identity = previous?.identity ?? opaque(binding, randomUUID())
        let grant = await issue(c, room, identity, expires)
        const actor = await requireAccess("campaigns.play")
        if (actor.realUserId !== user || actor.userId !== user) throw new DomainError(403, "Identidade inválida.")
        const fields = {
            instance: c.instance,
            campaign: canonical,
            member: String(member._id),
            user,
            version,
            sessionVersion,
            expires,
            revision: c.version,
            viewAs: actor.viewAsHeader,
            nonce: randomUUID(),
            closing: false,
        }
        const save = (upsert: boolean) =>
            admissions().updateOne(
                { _id, identity, closing: { $ne: true } },
                { $set: fields, $setOnInsert: { admittedAt: Date.now() } },
                { upsert },
            )
        const result = await save(!previous).catch(async (error: unknown) => {
            if (previous || !(error instanceof Error) || !("code" in error) || error.code !== 11000) throw error
            // Outra aba criou a geração. Só podemos atualizar essa mesma admissão ainda aberta.
            const active = await admissions().findOne({ _id, closing: false }, { projection: { identity: 1 } })
            if (!active) throw error
            identity = active.identity
            grant = await issue(c, room, identity, expires)
            return save(false)
        })
        if (!result.acknowledged || (!result.matchedCount && !result.upsertedCount)) throw Error("Admissão encerrada.")
        const participants = await participantMap(c.prefix, canonical, version)
        if (!participants.some((p) => p.identity === identity)) throw stale()
        const revision = (await config()).version
        const current = await requireCampaignMember(canonical, user)
        requireActiveCampaign(current.campaign.status)
        if (
            current.campaign.accessVersion !== version ||
            String(current.member._id) !== String(member._id) ||
            revision !== c.version ||
            Date.parse(grant.expiresAt) <= Date.now()
        )
            throw stale()
        scheduleRecordings(canonical)
        return { ...grant, accessVersion: version, participants }
    })
}
