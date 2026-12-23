"use client"

import { useId, useState } from "react"
import { MapPinned, RefreshCw, Search, Square } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/components/ui/opex/label"
import { Switch } from "@/components/ui/opex/switch"
import { Checkbox } from "@/core/ui/checkbox"
import { usePlaceEstimate, type PlaceActions } from "../../../hooks/useCampaignScenePrep"
import { PLACE_LIMITS } from "../../../scene-prep/constants"
import type { PlacesDto } from "../../../scene-prep/dto"
import { batchable } from "../../../scene-prep/view"
import { costText, plural } from "../materials/materials-ui"
import { CeilingField, ceilingOf, parseCeiling } from "./InspectButton"
import { PlaceBadge } from "./PlaceBadge"

/** Os lugares de uma sessão: escolher várias cenas, ver o custo antes e acompanhar cada uma. */
export function PlacesDialog({ sessionId, dto, editable, actions, onOpen, onClose }: { sessionId: string; dto: PlacesDto; editable: boolean; actions: PlaceActions; onOpen: (sceneId: string) => void; onClose: () => void }) {
    const id = useId()
    const allowed = editable ? batchable(dto.places) : []
    const [left, leave] = useState<ReadonlySet<string>>(new Set())
    const [ai, useAi] = useState(false)
    const [typed, setTyped] = useState<string | null>(null)
    const scenes = allowed.flatMap((place) => (left.has(place.id) ? [] : [place.id]))
    const inspecting = ai && dto.ai.available
    const estimate = usePlaceEstimate(dto.campaignId, inspecting ? scenes : [])
    const suggested = ceilingOf(estimate.data?.totalUsd ?? null)
    const limit = typed === null ? suggested : parseCeiling(typed)
    const ready = scenes.length > 0 && (!inspecting || (limit !== null && (Boolean(estimate.data) || estimate.isError)))
    const start = () => void actions.start({ sessionId, scenes, limitUsd: inspecting ? limit : null }).then(({ ok }) => ok && leave(new Set()))
    const toggle = (scene: string, on: boolean) => {
        const next = new Set(left)
        if (on) next.delete(scene)
        else next.add(scene)
        leave(next)
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="full" data-testid="places-dialog">
                <GlassModalHeader>
                    <GlassModalTitle>Lugares da sessão</GlassModalTitle>
                    <GlassModalDescription>Busca mapas e imagens para várias cenas de uma vez, em privado. Nada é gerado, publicado nem ligado sem você, e o mapa ativo da mesa não muda.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[60dvh] space-y-4 overflow-y-auto pr-1">
                    {!dto.places.length && <EmptyState card size="sm" title="Nenhuma cena nesta sessão" description="Crie as cenas no roteiro antes de preparar os lugares." />}
                    <ul className="space-y-2">
                        {dto.places.map((place) => {
                            const { run } = place
                            const can = allowed.includes(place)
                            const failed = run && !run.running && (run.image.state === "failed" || run.origin.state === "failed")
                            return (
                                <li key={place.id} data-testid="place-row" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                    {can && <Checkbox aria-label={`Incluir “${place.title}”`} checked={!left.has(place.id)} onCheckedChange={(on) => toggle(place.id, on === true)} />}
                                    <div className="min-w-0 flex-1 basis-48">
                                        <p className="break-words text-sm font-medium text-white">{place.title}</p>
                                        <PlaceBadge place={place} />
                                    </div>
                                    {editable && !place.played && run?.running && (
                                        <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Parar: ${place.title}`} onClick={() => void actions.cancel(place.id, run.revision)}>
                                            <Square aria-hidden /> Parar
                                        </Button>
                                    )}
                                    {editable && !place.played && failed && (
                                        <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Tentar de novo: ${place.title}`} onClick={() => void actions.retry(place.id, run.revision)}>
                                            <RefreshCw aria-hidden /> Tentar de novo
                                        </Button>
                                    )}
                                    <Button size="sm" variant="outline" aria-label={`Abrir o lugar de ${place.title}`} onClick={() => onOpen(place.id)}>
                                        <MapPinned aria-hidden /> Abrir
                                    </Button>
                                </li>
                            )
                        })}
                    </ul>
                    {allowed.length > 0 && (
                        <section aria-label="Conferência por IA" className="space-y-3 rounded-xl border border-white/10 p-3 text-sm text-white/80">
                            <div className="flex items-start gap-3">
                                <Switch id={id} checked={inspecting} disabled={!dto.ai.available} onCheckedChange={useAi} />
                                <div>
                                    <Label htmlFor={id}>Conferir com IA a primeira imagem de cada cena</Label>
                                    <p className="text-xs text-white/60">{dto.ai.available ? "Uma chamada paga por cena sugere a área do mapa, a grade e os segredos impressos. Sem ela, a busca não custa nada." : dto.ai.reason}</p>
                                </div>
                            </div>
                            {inspecting && scenes.length > 0 && (
                                <>
                                    <p role="status">
                                        {!estimate.data ? (estimate.isError ? "Não foi possível estimar o custo agora." : "Calculando o custo…") : estimate.data.totalUsd === null ? "O provedor não informa o preço deste modelo: o teto não consegue limitar estas chamadas." : `Custo estimado: ${costText(estimate.data.totalUsd)} por ${plural(scenes.length, ["cena", "cenas"])}.`}
                                    </p>
                                    <CeilingField value={typed} suggested={suggested} onChange={setTyped} />
                                </>
                            )}
                        </section>
                    )}
                </div>
                <GlassModalFooter>
                    {allowed.length > 0 && <p className="mr-auto text-xs text-white/60">Até {PLACE_LIMITS.batch} cenas por vez.</p>}
                    <Button variant="ghost" onClick={onClose}>
                        Fechar
                    </Button>
                    {allowed.length > 0 && (
                        <Button disabled={!ready || actions.busy} onClick={start}>
                            <Search aria-hidden /> {inspecting ? "Autorizar e preparar" : "Buscar imagens"} ({scenes.length})
                        </Button>
                    )}
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
