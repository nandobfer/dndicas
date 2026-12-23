import { useState } from "react"
import { GlassModal, GlassModalContent, GlassModalTitle, GlassModalDescription } from "@/components/ui/glass-modal"
import { GlassButton } from "@/components/ui/glass-button"
import type { Campaign } from "../../types"
import type { Npc } from "./CampaignNpcs"
import { ControlFields } from "./ControlFields"

export function NpcControlDialog({
    campaign,
    npc,
    close,
    save,
    pending,
}: {
    campaign: Campaign
    npc: Npc
    close: () => void
    save: (body: object) => Promise<unknown>
    pending: boolean
}) {
    const [member, setMember] = useState<string | null>(npc.controllerMemberId ?? null)
    const [permissions, set] = useState(npc.permissions?.read !== undefined ? npc.permissions : { read: true, edit: false, move: true })
    return (
        <GlassModal open onOpenChange={close}>
            <GlassModalContent className="space-y-4">
                <GlassModalTitle>Gerenciar controle</GlassModalTitle>
                <GlassModalDescription>{npc.source.name} · Escolha o responsável. Selecione Mestre para revogar a delegação.</GlassModalDescription>
                <ControlFields players={campaign.members.filter((m) => m.role === "player")} value={{ memberId: member, permissions }} onChange={(next) => { setMember(next.memberId); set(next.permissions) }} />
                <GlassButton variant="ghost" onClick={close}>
                    Cancelar
                </GlassButton>
                <GlassButton
                    disabled={pending}
                    onClick={() =>
                        void save({ memberId: member, permissions })
                            .then(close)
                            .catch(() => undefined)
                    }
                >
                    Salvar controle
                </GlassButton>
            </GlassModalContent>
        </GlassModal>
    )
}
