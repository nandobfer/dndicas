"use client"

import { lazy, Suspense, useState } from "react"
import { RefreshCw, Square } from "lucide-react"
import { toast } from "sonner"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import { apiErrorMessage } from "@/lib/api"
import { usePlaceActions, usePlaces, type PlaceActions } from "../../../hooks/useCampaignScenePrep"
import type { PlaceKind } from "../../../scene-prep/constants"
import type { PlaceDto, PlacesDto } from "../../../scene-prep/dto"
import { NO_EDIT, type ImageEdit, type PlaceSource } from "../../../scene-prep/schema"
import { nextTab, PLACE_TAB_LABELS, PLACE_TABS, tabStates, type PlaceTab } from "../../../scene-prep/view"
import type { Campaign } from "../../../types"
import { OpeningStatus } from "../../maps/CampaignMaps"
import { PreparationWindow } from "../../table/PreparationWindow"
import { useUnsavedGuard } from "../useUnsavedGuard"
import { STATE_ICONS, PlaceBadge } from "./PlaceBadge"
import { MapEditorHost, SceneEditorHost } from "./place-editors"
import { CheckStep, ImageStep, MapStep, OriginStep, ReviewStep } from "./PlaceSteps"
import { PlaceSkeleton } from "./PlaceSkeleton"
import { SourcePicker, type Picked } from "./SourcePicker"

const Battlemap = lazy(() => import("../../battlemaps/BattlemapWindow"))

/** Imagem escolhida e ainda não salva. */
export interface PlaceDraft {
    source: PlaceSource
    edit: ImageEdit
    name: string
    kind: Exclude<PlaceKind, "none">
    /** O mestre mudou algo que se perderia ao sair. */
    touched: boolean
}
type Editor = { type: "map"; id: string } | { type: "scene"; id: string } | { type: "battlemap"; source?: { mapId: string; versionId: string; sceneId?: string } }

export interface StepProps {
    campaign: Campaign
    place: PlaceDto
    dto: PlacesDto
    /** Dá para mudar algo agora. */
    editable: boolean
    actions: PlaceActions
    draft: PlaceDraft | null
    setDraft: (draft: PlaceDraft | null) => void
    pick: (picked: Picked, kind?: PlaceDraft["kind"]) => void
    go: (tab: PlaceTab | null) => void
    browse: () => void
    edit: (editor: Editor) => void
}
const STEPS: Record<PlaceTab, (props: StepProps) => React.ReactNode> = { origin: OriginStep, image: ImageStep, review: ReviewStep, map: MapStep, check: CheckStep }

/** Preparar o lugar de uma cena do roteiro (DND-136), da imagem à cena da mesa. Tudo é privado, e dá para sair e voltar. */
export default function PlaceWindow({ campaign, sessionId, sceneId, initial, close }: { campaign: Campaign; sessionId: string; sceneId: string; initial?: Picked; close: () => void }) {
    const query = usePlaces(campaign.id, sessionId)
    const actions = usePlaceActions(campaign.id)
    const [editor, edit] = useState<Editor | null>(null)
    const [picking, browse] = useState(false)
    const place = query.data?.places.find(({ id }) => id === sceneId)
    const [chosen, go] = useState<PlaceTab | null>(initial ? "image" : null)
    const [draft, setDraft] = useState<PlaceDraft | null>(() => initial ? { source: initial.source, edit: NO_EDIT, name: initial.name.slice(0, 120), kind: initial.map ? "map" : "ambience", touched: false } : null)
    const pick = ({ source, name, map }: Picked, kind?: PlaceDraft["kind"]) => {
        const before = place?.run?.kind
        setDraft({ source, edit: NO_EDIT, name: name.slice(0, 120), kind: kind ?? (before && before !== "none" ? before : map ? "map" : "ambience"), touched: false })
        browse(false)
        go("image")
    }
    return (
        <>
            <PreparationWindow wide title={place ? `Lugar · ${place.title}` : "Preparar lugar"} close={close}>
                {query.data && place ? (
                    <Body key={sceneId} {...{ campaign, place, actions, draft, setDraft, pick, edit, go, chosen }} dto={query.data} stale={query.isError} retry={() => void query.refetch()} browse={() => browse(true)} />
                ) : query.data ? (
                    <EmptyState card size="sm" title="Cena não encontrada" description="Ela pode ter saído do roteiro ou mudado de sessão." />
                ) : query.isError ? (
                    <ErrorState card size="sm" title="Não foi possível abrir o lugar." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
                ) : (
                    <PlaceSkeleton />
                )}
            </PreparationWindow>
            {picking && <SourcePicker campaign={campaign} onPick={pick} onClose={() => browse(false)} />}
            {editor?.type === "map" && <MapEditorHost campaign={campaign} id={editor.id} close={() => { edit(null); void query.refetch() }} />}
            {editor?.type === "scene" && <SceneEditorHost key={editor.id} campaign={campaign} id={editor.id} close={() => { edit(null); void query.refetch() }} maps={() => place?.linked && edit({ type: "map", id: place.linked.mapId })} />}
            {editor?.type === "battlemap" && place && (
                <Suspense fallback={<OpeningStatus label="Abrindo Battlemaps" />}>
                    <Battlemap
                        campaign={campaign}
                        source={editor.source}
                        seed={{ name: place.title.slice(0, 120), description: place.summary }}
                        // Só um mapa novo vira origem; a geometria de um mapa que já é deste lugar fica na cena.
                        onSaved={
                            editor.source
                                ? undefined
                                : (map) => {
                                      pick({ source: { source: "map", id: map.mapId, versionId: map.versionId }, name: map.name, map: true })
                                      toast.success("Mapa salvo. Ele já é a imagem escolhida deste lugar.")
                                  }
                        }
                        close={() => { edit(null); void query.refetch() }}
                    />
                </Suspense>
            )}
        </>
    )
}

function Body({ chosen, stale, retry, ...props }: Omit<StepProps, "editable"> & { chosen: PlaceTab | null; stale: boolean; retry: () => void }) {
    const { place, dto, campaign, actions, draft, setDraft, go } = props
    const { run } = place
    const [pending, setPending] = useState<PlaceTab | null>(null)
    const [leaving, setLeaving] = useUnsavedGuard(!!draft?.touched)
    const states = tabStates(place)
    const tab = chosen ?? nextTab(place)
    const owner = dto.canEdit && campaign.status === "active" && !place.played
    const editable = owner && !run?.running && !actions.busy
    const Step = STEPS[tab]
    const failed = run && !run.running && (run.image.state === "failed" || run.origin.state === "failed")
    // O recorte por salvar só existe em Origem e Imagem: nas outras etapas ele pareceria já valer.
    const select = (next: PlaceTab) => (draft?.touched && next !== "image" && next !== "origin" ? setPending(next) : go(next))
    return (
        <div className="h-full space-y-4 overflow-y-auto p-4 text-sm text-white/80" data-testid="place-window">
            <div className="flex flex-wrap items-center gap-2">
                <PlaceBadge place={place} className="mr-auto" />
                {owner && run?.running && (
                    <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.cancel(place.id, run.revision)}>
                        <Square aria-hidden /> Parar
                    </Button>
                )}
                {owner && failed && (
                    <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => void actions.retry(place.id, run.revision)}>
                        <RefreshCw aria-hidden /> Tentar de novo
                    </Button>
                )}
            </div>
            {stale && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-amber-100">
                    <span className="mr-auto">Não foi possível atualizar. O que está na tela pode ser antigo.</span>
                    <Button size="sm" variant="ghost" onClick={retry}>
                        Tentar de novo
                    </Button>
                </div>
            )}
            {place.played && <p className="text-xs text-emerald-200">Esta cena já aconteceu: o lugar fica para consulta.</p>}
            <IntegrationTabs
                label="Etapas do lugar"
                tabs={PLACE_TABS.map((id) => ({ id, label: PLACE_TAB_LABELS[id], icon: STATE_ICONS[states[id]] }))}
                active={tab}
                onSelect={select}
                pendingTab={pending}
                onCancelDiscard={() => setPending(null)}
                onConfirmDiscard={() => {
                    setDraft(null)
                    go(pending)
                    setPending(null)
                }}
            >
                <Step {...props} editable={editable} />
            </IntegrationTabs>
            <ConfirmDialog
                open={leaving !== null}
                onOpenChange={(open) => !open && setLeaving(null)}
                title="Sair sem salvar a imagem?"
                description="O recorte e as áreas cobertas que você acabou de marcar se perdem."
                confirmLabel="Sair sem salvar"
                variant="destructive"
                onConfirm={() => {
                    const next = leaving
                    setLeaving(null)
                    next?.()
                }}
            />
        </div>
    )
}
