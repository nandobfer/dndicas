import { useState } from "react"
import { GlassModal, GlassModalContent, GlassModalTitle, GlassModalDescription } from "@/components/ui/glass-modal"
import { GlassButton } from "@/components/ui/glass-button"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/core/ui/select"
import type { Campaign } from "../../types"
import type { Npc } from "./CampaignNpcs"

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
    const [member, setMember] = useState(npc.controllerMemberId ?? "master")
    const [permissions, set] = useState(npc.permissions?.read !== undefined ? npc.permissions : { read: true, edit: false, move: true })
    const labels = { read: "Permitir visualizar a ficha", edit: "Permitir editar a ficha", move: "Permitir mover o token" }
    return (
        <GlassModal open onOpenChange={close}>
            <GlassModalContent className="space-y-4">
                <GlassModalTitle>Gerenciar controle</GlassModalTitle>
                <GlassModalDescription>{npc.source.name} · Escolha o responsável. Selecione Mestre para revogar a delegação.</GlassModalDescription>
                <Select value={member} onValueChange={setMember}>
                    <SelectTrigger aria-label="Responsável">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="master">Mestre</SelectItem>
                        {campaign.members
                            .filter((m) => m.role === "player")
                            .map((m) => (
                                <SelectItem key={m.id} value={m.id}>
                                    {m.name}
                                </SelectItem>
                            ))}
                    </SelectContent>
                </Select>
                {member !== "master" &&
                    (Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
                        <label className="flex items-center gap-2" key={key}>
                            <Checkbox
                                checked={permissions[key]}
                                disabled={key === "edit" && !permissions.read}
                                onCheckedChange={(v) => set({ ...permissions, [key]: v === true, ...(key === "read" && !v ? { edit: false } : {}) })}
                            />
                            {labels[key]}
                        </label>
                    ))}
                <GlassButton variant="ghost" onClick={close}>
                    Cancelar
                </GlassButton>
                <GlassButton
                    disabled={pending}
                    onClick={() =>
                        void save({ memberId: member === "master" ? null : member, permissions })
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
