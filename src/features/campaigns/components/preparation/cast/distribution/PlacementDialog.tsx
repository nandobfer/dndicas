"use client"

import { useState } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { REASONS } from "../../../../cast/distribution/constants"
import type { DistributionSceneDto } from "../../../../cast/distribution/dto"
import { usePlacementEstimate, type DistributionActions } from "../../../../hooks/useCastDistribution"
import { costText, plural } from "../../materials/materials-ui"

/** O que a IA vai analisar e quanto custa, antes de qualquer gasto. */
export function PlacementDialog({ campaignId, sessionId, scenes, initial, actions, onClose }: { campaignId: string; sessionId: string; scenes: readonly DistributionSceneDto[]; initial: readonly string[]; actions: DistributionActions; onClose: () => void }) {
    // As cenas de quando a janela abriu: mudar a lista por baixo mudaria a conta sem o mestre ver.
    const [listed] = useState(scenes)
    const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(initial))
    const estimate = usePlacementEstimate(campaignId, sessionId, listed.map((scene) => scene.id), listed.length > 0)
    const { data } = estimate
    const chosen = data?.scenes.filter((row) => picked.has(row.sceneId)) ?? []
    const total = chosen.some((row) => row.usd === null) ? null : chosen.reduce((sum, row) => sum + row.usd!, 0)
    const toggle = (id: string) =>
        setPicked((before) => {
            const next = new Set(before)
            if (!next.delete(id)) next.add(id)
            return next
        })
    const send = async () => {
        if (data?.model && (await actions.analyse(chosen.map((row) => ({ id: row.sceneId, quote: row.quote })), data.model))) onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="lg" data-testid="cast-placement">
                <GlassModalHeader>
                    <GlassModalTitle>Posicionar com IA</GlassModalTitle>
                    <GlassModalDescription>A IA lê o roteiro e a planta de cada cena e decide quem está nela, onde e se fica oculto. O que você já ajustou e as regras dos encontros não mudam.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-3 text-sm text-white/80">
                    <ul aria-label="Cenas para analisar" className="space-y-2">
                        {listed.map((scene) => {
                            const row = data?.scenes.find((item) => item.sceneId === scene.id)
                            return (
                                <li key={scene.id}>
                                    <label className="flex items-start gap-3 rounded-xl border border-white/10 p-2.5">
                                        <Checkbox className="mt-0.5" checked={picked.has(scene.id)} aria-label={scene.name} onCheckedChange={() => toggle(scene.id)} />
                                        <span className="min-w-0 flex-1">
                                            <span className="block break-words text-white">{scene.name}</span>
                                            <span className="block text-xs text-white/60">
                                                {row ? `${plural(row.people, ["participante", "participantes"])} · ${row.reused ? "já analisada, sem custo novo" : costText(row.usd)}` : estimate.isFetching ? "Calculando…" : "Nada para posicionar agora."}
                                            </span>
                                            {scene.blocked === "open" && <span className="block text-xs text-amber-200">{REASONS.open.split(".")[0]}. O resultado fica no rascunho.</span>}
                                        </span>
                                    </label>
                                </li>
                            )
                        })}
                    </ul>
                    <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        {estimate.isFetching ? (
                            <>
                                <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                            </>
                        ) : estimate.isError || !data ? (
                            "Não foi possível estimar o custo agora."
                        ) : !chosen.length ? (
                            "Escolha ao menos uma cena com participantes."
                        ) : (
                            `${plural(chosen.filter((row) => !row.reused).length, ["análise nova", "análises novas"])}. ${total === null ? "Não há como estimar o custo com o modelo escolhido." : `Custo estimado: ${costText(total)}.`}`
                        )}
                    </p>
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || estimate.isFetching || estimate.isError || !data?.model || !chosen.length} onClick={() => void send()}>
                        <Sparkles aria-hidden /> Posicionar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
