"use client"

import { CampaignInvitePanel } from "@/features/campaign-shared/components/CampaignInvitePanel"
import { MADDOX_HARNESS_SINGLEPLAYER_MESSAGE as HARNESS_SINGLEPLAYER_TEXT } from "../../constants"
import { maddoxInviteUrl, useMaddoxInviteLink, useRotateMaddoxInvite } from "../../hooks/useMaddoxCampaigns"

/** Link de convite (só o dono): copiar e gerar outro (o anterior deixa de funcionar). */
export function InvitePanel({ campaignId, open: inviteOpen, singleplayer = false }: { campaignId: string; open: boolean; singleplayer?: boolean }) {
    // DND-28: campanha jogada pelo terminal é singleplayer: sem link de convite.
    const open = inviteOpen && !singleplayer
    const link = useMaddoxInviteLink(campaignId, open)
    const rotate = useRotateMaddoxInvite(campaignId)
    const url = link.data ? maddoxInviteUrl(link.data.token) : ""
    return (
        <CampaignInvitePanel
            open={open}
            link={link}
            url={url}
            rotate={rotate}
            description={
                open
                    ? "Envie o link para quem você quer na mesa. Quem entrar depois do início faz a entrevista de personagem e é apresentado em seguida."
                    : singleplayer
                      ? HARNESS_SINGLEPLAYER_TEXT
                      : "A campanha foi encerrada e não aceita novos jogadores."
            }
        />
    )
}
