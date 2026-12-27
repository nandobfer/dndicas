"use client"
import { Crown, UserRound } from "lucide-react"
import { CampaignCardLayout } from "@/features/campaign-shared/components/CampaignCardLayout"
import { StaticMemberAvatar, RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { createdLabel, levelsText } from "../adventures/labels"
import { CAMPAIGN_FORMAT_LABELS } from "../format/constants"
import { defaultsSummary } from "../format/view"
import { showsPlanning } from "../oneshot/rules"
import type { Campaign } from "../types"
import { campaignRoutes } from "../routes"
import { ReplayButton } from "./adventures/ReplayButton"
import { TimingButton } from "./adventures/timing/TimingSummary"

export function CampaignBadges({ campaign }: { campaign: Campaign }) {
    const owner = campaign.me.role === "owner",
        active = campaign.status === "active"
    return (
        <>
            <RarityChip color={rarityColors.rare}>D&amp;D</RarityChip>
            {campaign.kind === "adventure" && <RarityChip color={rarityColors.veryRare}>Aventura</RarityChip>}
            {campaign.format && showsPlanning(campaign) && <RarityChip color={campaign.format === "one_shot" ? rarityColors.artifact : rarityColors.common}>{CAMPAIGN_FORMAT_LABELS[campaign.format]}</RarityChip>}
            {(campaign.kind !== "adventure" || !active) && <RarityChip color={active ? rarityColors.uncommon : rarityColors.common}>{active ? "Ativa" : "Arquivada"}</RarityChip>}
            {campaign.concluded && <RarityChip color={rarityColors.artifact}>História concluída</RarityChip>}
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
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
/** O previsto para o jogo, os níveis e o tamanho da aventura, de onde veio e as campanhas que nasceram dela. */
function detailLines(campaign: Campaign): string[] {
    const { adventure, origin, format } = campaign
    const defaults = showsPlanning(campaign) ? campaign.defaults : undefined
    const { levels, chapters = 0, sessions = 0, created = [] } = adventure ?? {}
    // O nível que o previsto já diz não se repete.
    const same = levels && levels.from === levels.to && levels.from === defaults?.level
    const size = [levels && !same && levelsText(levels), chapters && plural(chapters, "capítulo", "capítulos"), sessions && plural(sessions, "sessão", "sessões")].filter(Boolean).join(" · ")
    const lines = [defaults && defaultsSummary(defaults), size && size[0]!.toUpperCase() + size.slice(1), origin && `A partir de “${origin.name}”`, created.length > 0 && `${createdLabel(adventure && format)}: ${created.map((row) => row.name).join(", ")}`].filter((line): line is string => !!line)
    return [...new Set(lines)]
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
            detail={
                <div className="min-w-0 space-y-1">
                    {campaign.description && <p className="line-clamp-2 break-words [overflow-wrap:anywhere]">{campaign.description}</p>}
                    {detailLines(campaign).map((line) => (
                        <p key={line} className="line-clamp-2 break-words text-xs text-white/60">
                            {line}
                        </p>
                    ))}
                    {/* Fora do link do cartão, que fica por baixo e não recebe este clique. */}
                    {campaign.me.role === "owner" && (campaign.concluded || campaign.adventure?.played) && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            <ReplayButton source={campaign} size="sm" variant="outline" className="pointer-events-auto relative z-10 h-auto min-h-8 whitespace-normal" />
                            <TimingButton campaignId={campaign.id} variant="outline" className="pointer-events-auto relative z-10 h-auto min-h-8 whitespace-normal" />
                        </div>
                    )}
                </div>
            }
            avatar={(m) => <StaticMemberAvatar key={m.id} name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} />}
        />
    )
}
