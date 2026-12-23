"use client"

import { lazy, Suspense, useState } from "react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/components/ui/opex/label"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { usePlaces } from "../../../hooks/useCampaignScenePrep"
import { useSessionPreps } from "../../../hooks/useCampaignSessionPrep"
import type { Campaign } from "../../../types"
import { OpeningStatus } from "../../maps/CampaignMaps"
import { PlaceBadge } from "./PlaceBadge"
import type { Picked } from "./SourcePicker"

const PlaceWindow = lazy(() => import("./PlaceWindow"))

/** Recortar uma página do material: o recorte pertence ao lugar de uma cena do roteiro, então primeiro se escolhe a cena. */
export function CropForScene({ campaign, picked, session: preferred, onClose }: { campaign: Campaign; picked: Picked; session?: string | null; onClose: () => void }) {
    const sessions = useSessionPreps(campaign.id)
    const open = sessions.data?.sessions.filter(({ scenes }) => scenes > 0) ?? []
    const [typed, setTyped] = useState<string | null>(preferred ?? null)
    const [scene, choose] = useState<string | null>(null)
    const session = open.find(({ id }) => id === typed) ?? open.find(({ lived }) => !lived) ?? open[0]
    const places = usePlaces(campaign.id, session?.id ?? "", !!session)
    if (scene && session)
        return (
            <Suspense fallback={<OpeningStatus label="Abrindo o lugar" />}>
                <PlaceWindow campaign={campaign} sessionId={session.id} sceneId={scene} initial={picked} close={onClose} />
            </Suspense>
        )
    const failed = sessions.isError && !sessions.data ? sessions : places.isError && !places.data ? places : null
    const free = places.data?.places.filter(({ played }) => !played) ?? []
    return (
        <GlassModal open onOpenChange={(next) => !next && onClose()}>
            <GlassModalContent data-testid="crop-for-scene">
                <GlassModalHeader>
                    <GlassModalTitle>Recortar para qual cena?</GlassModalTitle>
                    <GlassModalDescription>O recorte vira o mapa ou a ambientação da cena escolhida, em privado. O material não muda.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    {failed ? (
                        <ErrorState card size="sm" title="Não foi possível abrir as cenas." onRetry={() => void failed.refetch()} isRetrying={failed.isFetching} />
                    ) : !sessions.data ? (
                        <Skeleton className="h-10 rounded-xl" />
                    ) : !session ? (
                        <EmptyState card size="sm" title="Nenhuma cena no roteiro" description="Prepare uma sessão com cenas antes de recortar um mapa para ela." />
                    ) : (
                        <>
                            <div className="space-y-1.5">
                                <Label htmlFor="crop-session">Sessão</Label>
                                <Select value={session.id} onValueChange={setTyped}>
                                    <SelectTrigger id="crop-session" aria-label="Sessão">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {open.map(({ id, title }) => (
                                            <SelectItem key={id} value={id}>
                                                {title}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            {!places.data ? (
                                <Skeleton className="h-24 rounded-xl" />
                            ) : free.length ? (
                                <ul aria-label="Cenas" className="max-h-[45dvh] space-y-2 overflow-y-auto">
                                    {free.map((place) => (
                                        <li key={place.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 p-3">
                                            <div className="min-w-0 flex-1 basis-40">
                                                <p className="break-words text-sm font-medium text-white">{place.title}</p>
                                                <PlaceBadge place={place} />
                                            </div>
                                            <Button size="sm" variant="outline" disabled={!places.data.canEdit || place.run?.running} aria-label={`Recortar para ${place.title}`} onClick={() => choose(place.id)}>
                                                Recortar
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <EmptyState card size="sm" title="Todas as cenas desta sessão já aconteceram" />
                            )}
                        </>
                    )}
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}
