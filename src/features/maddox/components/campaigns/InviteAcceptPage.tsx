"use client"

import { CampaignInviteLayout } from "@/features/campaign-shared/components/CampaignInviteLayout"
import { maddoxRoutes } from "@/features/maddox/routes"
import { MADDOX_HARNESS_SINGLEPLAYER_MESSAGE, MADDOX_RIGOR_LEVEL_DEFS } from "../../constants"
import { useJoinMaddoxCampaign, useMaddoxInvitePreview } from "../../hooks/useMaddoxCampaigns"
import { RigorChip, StatusChip, rigorColor } from "./campaign-visuals"

/** `/campanhas-maddox/convite/[token]`: resumo da campanha e "Entrar na campanha". */
export function InviteAcceptPage({ token }: { token: string }) {
    const preview = useMaddoxInvitePreview(token)
    const join = useJoinMaddoxCampaign(token)
    return (
        <CampaignInviteLayout
            preview={preview}
            join={join}
            routes={maddoxRoutes}
            colorOf={(invite) => rigorColor(invite.rigor)}
            badges={(invite) => (
                <>
                    <RigorChip rigor={invite.rigor} />
                    <StatusChip status={invite.status} />
                </>
            )}
            description={(invite) => MADDOX_RIGOR_LEVEL_DEFS[invite.rigor].description}
            closed={(invite) => (invite.inviteOpen ? null : invite.singleplayer ? MADDOX_HARNESS_SINGLEPLAYER_MESSAGE : "Esta campanha não aceita novos jogadores.")}
            openLabel="Você já participa: abrir campanha"
            notice={(invite) =>
                invite.status !== "lobby" && (
                    <p className="text-xs text-white/50">
                        A campanha já começou: depois de entrar, você faz a entrevista de personagem e o Maddox apresenta seu personagem à mesa.
                    </p>
                )
            }
        />
    )
}
