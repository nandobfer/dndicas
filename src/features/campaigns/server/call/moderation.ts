import { requireCampaignOwner } from "../access"
import { MemberModel } from "../../models"
import { recordAudit } from "@/lib/db"
import { config } from "@/features/livekit/server/config"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { admissions } from "@/features/livekit/server/recovery"
import { withGate } from "@/features/livekit/server/rotation"
import { muteMicrophone, unavailable } from "@/features/livekit/server/moderation"
import { admissionKey } from "./access"

export async function mutePlayer(id: string, user: string, memberId: string, version: number, verify: () => Promise<void>) {
    const campaign = await requireCampaignOwner(id, user)
    const canonical = String(campaign._id)
    if (campaign.accessVersion !== version) throw unavailable()
    await withGate(false, async (held) => {
        const c = await config(),
            room = campaignRoom(c.prefix, canonical, version)
        async function target() {
            const player = await MemberModel.findOne({ _id: memberId, campaignId: canonical, status: "joined", role: "player" })
            if (!player || player.userId === user) throw unavailable()
            const row = await admissions().findOne({
                _id: admissionKey(room, c.prefix, canonical, String(player._id)),
                instance: c.instance,
                campaign: canonical,
                user: player.userId,
                version,
                revision: c.version,
                closing: false,
                expires: { $gt: Date.now() },
            })
            if (!row) throw unavailable()
            return row
        }
        const before = await target()
        await muteMicrophone(c, room, before.identity, async () => {
            await held()
            await verify()
            const current = await requireCampaignOwner(canonical, user)
            if (current.accessVersion !== version || (await target()).nonce !== before.nonce) throw unavailable()
        })
        await recordAudit({
            userId: user,
            entidade: "Campanha",
            entidadeId: canonical,
            acao: "ATUALIZAR",
            depois: { operacao: "silenciar_microfone", memberId },
        })
    })
}
