"use client"
import { CampaignInviteLayout } from "@/features/campaign-shared/components/CampaignInviteLayout"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { campaignRoutes } from "../routes"
import { useCampaignInvite } from "../hooks/useCampaigns"

export function InviteAcceptPage({ token }: { token: string }) {
    const { preview, join } = useCampaignInvite(token)
    return (
        <CampaignInviteLayout
            preview={preview}
            join={join}
            routes={campaignRoutes}
            colorOf={() => rarityColors.rare}
            badges={() => <RarityChip color={rarityColors.rare}>D&amp;D</RarityChip>}
            description={(invite) => (invite.alreadyMember ? "Você já participa desta campanha." : "Entre como jogador para conhecer o grupo no lobby.")}
        />
    )
}
