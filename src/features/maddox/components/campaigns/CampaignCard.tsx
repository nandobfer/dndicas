"use client"

import { maddoxRoutes } from "@/features/maddox/routes"
import { CampaignCardLayout } from "@/features/campaign-shared/components/CampaignCardLayout"
import { Crown, UserRound } from "lucide-react"
import { rarityColors } from "@/lib/config/colors"
import type { MaddoxCampaignListItemDto } from "../../campaign-types"
import { MADDOX_AVATAR_CONTEXT, MADDOX_CHARACTER_UNNAMED_LABEL, MADDOX_TACTICAL_COMBAT_RIGORS, memberAvatarContext } from "../../constants"
import { MemberAvatar, OpexChip, CombatDifficultyChip, DensityChip, RarityChip, RigorChip, StartingLevelChip, StartingStageLine, StatusChip, rigorColor } from "./campaign-visuals"

/** Card largo (um por linha) de uma campanha: capa, rigor e status em cores de raridade, membros e personagem. */
export function CampaignCard({ campaign, index = 0 }: { campaign: MaddoxCampaignListItemDto; index?: number }) {
    const color = rigorColor(campaign.rigor)
    return (
        <CampaignCardLayout
            campaign={campaign}
            index={index}
            href={maddoxRoutes.detail(campaign.id)}
            interactive
            imageUrl={campaign.lastSceneImageUrl ?? campaign.coverUrl}
            color={color}
            subtitle={
                <>
                    <p className="text-xs text-white/60">Mestre: Maddox · criada por {campaign.ownerName}</p>
                    <StartingStageLine campaign={campaign} className="mt-1 text-xs" />
                </>
            }
            badges={
                <>
                    <RigorChip rigor={campaign.rigor} />
                    <DensityChip density={campaign.density} />
                    {MADDOX_TACTICAL_COMBAT_RIGORS.includes(campaign.rigor) && <CombatDifficultyChip level={campaign.combatDifficulty} />}
                    <StatusChip status={campaign.status} />
                    <StartingLevelChip campaign={campaign} />
                    <RarityChip color={campaign.myRole === "owner" ? rarityColors.legendary : rarityColors.veryRare}>
                        {campaign.myRole === "owner" ? <Crown className="h-3 w-3" aria-hidden /> : <UserRound className="h-3 w-3" aria-hidden />}
                        {campaign.myRole === "owner" ? "Dono" : "Jogador"}
                    </RarityChip>
                </>
            }
            detail={
                campaign.myCharacter ? (
                    <>
                        <span className="pointer-events-auto relative z-10 flex">
                            <MemberAvatar
                                name={campaign.myCharacter.name || MADDOX_CHARACTER_UNNAMED_LABEL}
                                imageUrl={campaign.myCharacter.portraitUrl}
                                color={color}
                                context={MADDOX_AVATAR_CONTEXT.mine}
                                className="h-7 w-7"
                            />
                        </span>
                        <span>
                            Seu personagem: <span className="font-medium text-white">{campaign.myCharacter.name || MADDOX_CHARACTER_UNNAMED_LABEL}</span>
                        </span>
                    </>
                ) : (
                    <span className="text-white/50">Você ainda não criou seu personagem</span>
                )
            }
            avatar={(member) => (
                <MemberAvatar
                    key={member.id}
                    name={member.character?.name || member.name}
                    imageUrl={member.character?.portraitUrl ?? member.avatarUrl}
                    context={memberAvatarContext({ opex: member.kind === "opex", role: member.role, playerName: member.character?.name ? member.name : null })}
                />
            )}
            extraInfo={
                campaign.members.some((member) => member.kind === "opex") && (
                    <span className="flex items-center gap-1 text-xs text-white/60" data-testid="campaign-card-opex">
                        <OpexChip /> {campaign.members.filter((member) => member.kind === "opex").length}
                    </span>
                )
            }
            footnote={campaign.turnNumber > 0 ? ` · turno ${campaign.turnNumber}` : ""}
        />
    )
}
