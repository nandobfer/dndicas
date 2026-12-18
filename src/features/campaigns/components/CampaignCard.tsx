"use client"
import { Crown, UserRound } from "lucide-react"
import { CampaignCardLayout } from "@/features/campaign-shared/components/CampaignCardLayout"
import { StaticMemberAvatar, RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import type { Campaign } from "../types"
import { campaignRoutes } from "../routes"

export function CampaignBadges({ campaign }: { campaign: Campaign }) {
    const owner = campaign.me.role === "owner",
        active = campaign.status === "active"
    return (
        <>
            <RarityChip color={rarityColors.rare}>D&amp;D</RarityChip>
            <RarityChip color={active ? rarityColors.uncommon : rarityColors.common}>{active ? "Ativa" : "Arquivada"}</RarityChip>
            <RarityChip color={owner ? rarityColors.legendary : rarityColors.veryRare}>
                {owner ? (
                    <>
                        <Crown size={12} />
                        Mestre
                    </>
                ) : (
                    <>
                        <UserRound size={12} />
                        Jogador
                    </>
                )}
            </RarityChip>
        </>
    )
}
export function CampaignCard({ campaign, index }: { campaign: Campaign; index: number }) {
    return (
        <CampaignCardLayout
            campaign={campaign}
            index={index}
            href={campaignRoutes.detail(campaign.id)}
            imageUrl={campaign.coverUrl}
            color={campaign.me.primaryColor}
            subtitle={<p className="text-xs text-white/60">Mestre: {campaign.ownerName}</p>}
            badges={<CampaignBadges campaign={campaign} />}
            detail={<p className="line-clamp-2 break-words [overflow-wrap:anywhere]">{campaign.description}</p>}
            avatar={(m) => <StaticMemberAvatar key={m.id} name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} />}
        />
    )
}
