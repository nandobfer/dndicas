"use client"

import { useState } from "react"
import { MapPin } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { CastDto, CastMemberDto } from "../../../cast/dto"
import type { CastActions } from "../../../hooks/useCampaignCast"
import { plural } from "../materials/materials-ui"

/** Os tokens entram no rascunho da cena; posicionar é na mesa. */
export function CastPlaceDialog({ scenes, members: listed, actions, onClose }: { scenes: CastDto["scenes"]; members: readonly CastMemberDto[]; actions: CastActions; onClose: () => void }) {
    // Quem o mestre viu ao abrir: se o elenco mudar por baixo, o servidor recusa em vez de levar um homônimo.
    const [members] = useState(listed)
    const [sceneId, setSceneId] = useState(scenes[0]?.id ?? "")
    const scene = scenes.find((row) => row.id === sceneId)
    const ready = members.flatMap((member) => member.sheets.filter((sheet) => sheet.state === "ready"))
    const there = ready.filter((sheet) => sheet.scenes.includes(sceneId)).length
    const visible = members.filter((member) => !member.token.hidden)
    const send = async () => {
        const result = await actions.place({ sceneId, items: members.map(({ id, revision }) => ({ id, revision })) })
        // No conflito, o mestre volta ao elenco para ver quem é quem antes de confirmar de novo.
        if (result !== "failed") onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="md" data-testid="cast-place">
                <GlassModalHeader>
                    <GlassModalTitle>Levar à cena</GlassModalTitle>
                    <GlassModalDescription>Os tokens entram juntos no centro do mapa, no rascunho da cena. Os jogadores só veem depois que você publicar. Para pôr cada um na sua cena, use a aba Nas cenas.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-3 text-sm text-white/80">
                    {scenes.length ? (
                        <Select value={sceneId} onValueChange={setSceneId}>
                            <SelectTrigger aria-label="Cena">
                                <SelectValue placeholder="Escolha a cena" />
                            </SelectTrigger>
                            <SelectContent>
                                {scenes.map((row) => (
                                    <SelectItem key={row.id} value={row.id}>
                                        {`${row.name}${row.linked ? " · deste roteiro" : ""}${row.open ? " · aberta na mesa" : ""}`}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    ) : (
                        <p>Esta campanha ainda não tem cenas. Crie uma na área Cenas.</p>
                    )}
                    <p role="status">
                        {plural(ready.length - there, ["token entra", "tokens entram"])}.{there > 0 && ` ${plural(there, ["já está nela e é pulado", "já estão nela e são pulados"])}.`}
                    </p>
                    {scene?.open && <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-amber-100">Esta cena está aberta na mesa. Os tokens ficam no rascunho até você publicar.</p>}
                    {visible.length > 0 && <p className="text-xs text-amber-200">Ao publicar, os jogadores verão: {visible.map((member) => member.name).join(", ")}.</p>}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || !scene || there === ready.length} onClick={() => void send()}>
                        <MapPin aria-hidden /> Levar à cena
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
