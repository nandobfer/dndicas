"use client"

import { useState } from "react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import type { CastDto, CastMemberDto } from "../../../cast/dto"
import type { CastUpdateInput } from "../../../cast/schema"
import { isLinked } from "../../../cast/view"
import type { CastActions } from "../../../hooks/useCampaignCast"
import { ControlFields, type NpcControl } from "../ControlFields"
import { plural } from "../materials/materials-ui"

const KEEP = { value: "keep", label: "Não mudar" } as const

/** Token, PV inicial e permissões de vários de uma vez. */
export function CastAdjustDialog({ members, players, actions, onClose }: { members: readonly CastMemberDto[]; players: CastDto["players"]; actions: CastActions; onClose: () => void }) {
    const [hidden, setHidden] = useState<"keep" | "hidden" | "visible">("keep")
    const [hp, setHp] = useState<"keep" | "average" | "roll">("keep")
    const [who, setWho] = useState<"keep" | "set">("keep")
    const [control, setControl] = useState<NpcControl>({ memberId: null, permissions: { read: true, edit: false, move: true } })
    const [left, setLeft] = useState<readonly string[]>([])
    const linked = members.filter(isLinked)
    const save = async () => {
        const failed: string[] = []
        // Um de cada vez: cada participante tem a sua revisão, e a falha de um não impede os outros.
        for (const member of members) {
            const input: CastUpdateInput = {
                ...(hidden === "keep" ? {} : { token: { name: member.token.name, side: member.token.side, hidden: hidden === "hidden" } }),
                ...(hp === "keep" ? {} : { hp }),
                ...(who === "keep" || isLinked(member) ? {} : { control }),
            }
            if (Object.keys(input).length && (await actions.update(member, input)) !== "saved") failed.push(member.name)
        }
        if (failed.length) setLeft(failed)
        else onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="lg" data-testid="cast-adjust">
                <GlassModalHeader>
                    <GlassModalTitle>Ajustar {plural(members.length, ["participante", "participantes"])}</GlassModalTitle>
                    <GlassModalDescription>Só muda o que você escolher aqui.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4 text-sm text-white/80">
                    <div className="space-y-1.5">
                        <span className="block font-medium text-white">Token na cena</span>
                        <OptionTabs aria-label="Token na cena" value={hidden} options={[KEEP, { value: "hidden", label: "Oculto" }, { value: "visible", label: "Visível" }]} onChange={setHidden} />
                    </div>
                    <div className="space-y-1.5">
                        <span className="block font-medium text-white">PV inicial das fichas novas</span>
                        <OptionTabs aria-label="PV inicial" value={hp} options={[KEEP, { value: "average", label: "Média" }, { value: "roll", label: "Rolar" }]} onChange={setHp} />
                    </div>
                    <div className="space-y-2">
                        <span className="block font-medium text-white">Quem controla</span>
                        <OptionTabs aria-label="Quem controla" value={who} options={[KEEP, { value: "set", label: "Definir" }]} onChange={setWho} />
                        {who === "set" && <ControlFields players={players} value={control} onChange={setControl} />}
                        {who === "set" && linked.length > 0 && <p className="text-xs text-white/60">Quem já tinha ficha mantém a permissão dela: {linked.map((member) => member.name).join(", ")}.</p>}
                    </div>
                    {left.length > 0 && (
                        <p role="alert" className="text-xs text-amber-200">
                            Não mudou: {left.join(", ")}. Confira e tente de novo.
                        </p>
                    )}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || (hidden === "keep" && hp === "keep" && who === "keep")} onClick={() => void save()}>
                        Aplicar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
