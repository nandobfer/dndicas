import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { requireAccess } from "@/features/perfix/server/access"
import { config } from "@/features/livekit/server/config"
import { campaignRoom, issue, opaque } from "@/features/livekit/server/tokens"
import { admissions } from "@/features/livekit/server/recovery"
import { withGate } from "@/features/livekit/server/rotation"
import { MemberModel } from "../../models"
import { requireActiveCampaign, requireCampaignMember } from "../access"
import type { CampaignCallAccess } from "@/features/livekit/types"

const attempts = new Map<string, number[]>()
async function participantMap(prefix: string, canonical: string) {
    const ids = await MemberModel.distinct("_id", { campaignId: canonical, status: "joined" })
    return ids.map((mid) => ({ memberId: String(mid), identity: opaque(prefix, canonical, String(mid)) }))
}
export async function roster(id: string, user: string) {
    const { campaign } = await requireCampaignMember(id, user)
    requireActiveCampaign(campaign.status)
    const canonical = String(campaign._id),
        { prefix } = await config()
    const participants = await participantMap(prefix, canonical)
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
        const identity = opaque(c.prefix, canonical, String(member._id))
        const participants = await participantMap(c.prefix, canonical)
        const grant = await issue(c, room, identity, expires)
        const actor = await requireAccess("campaigns.play")
        if (actor.realUserId !== user || actor.userId !== user) throw new DomainError(403, "Identidade inválida.")
        const nonce = randomUUID(),
            _id = opaque(room, identity)
        const result = await admissions().updateOne(
            { _id, closing: { $ne: true } },
            {
                $set: {
                    instance: c.instance,
                    campaign: canonical,
                    user,
                    identity,
                    version,
                    sessionVersion,
                    expires,
                    revision: c.version,
                    viewAs: actor.viewAsHeader,
                    nonce,
                    closing: false,
                },
            },
            { upsert: true },
        )
        if (!result.acknowledged) throw stale()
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
        return { ...grant, accessVersion: version, participants }
    })
}
