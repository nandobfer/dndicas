"use client"

import { useState } from "react"
import { Clapperboard, Plus, Unlink } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { CampaignFormDialog } from "@/features/campaign-shared/components/CampaignFormDialog"
import type { AtlasCardDto, AtlasPlaceDto, AtlasSceneDto } from "../../atlas/types"
import type { AtlasActions } from "../../hooks/useCampaignAtlas"
import { useCampaignScenes } from "../../hooks/useCampaignScenes"
import type { MapItem } from "../../maps/schema"
import type { Campaign } from "../../types"
import { SceneEditorHost } from "../preparation/scene-prep/place-editors"
import { MapChoice } from "./MapChoice"

type AtlasPlannedScene = NonNullable<AtlasCardDto["master"]>["planned"][number]

function NewSceneDialog({ campaign, place, actions, onClose, onCreated }: { campaign: Campaign; place: AtlasPlaceDto; actions: AtlasActions; onClose: () => void; onCreated: (sceneId: string) => void }) {
    const [name, setName] = useState(place.title)
    const [map, setMap] = useState<MapItem | null>(null)
    return (
        <CampaignFormDialog
            open
            full
            onOpenChange={(open) => !open && !actions.busy && onClose()}
            title={`Nova cena em ${place.title}`}
            description="A cena nasce em preparação: a mesa dos jogadores não muda."
            onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (!map?.calibrated || !name.trim()) return
                void actions.addScene(place.id, place.master!.revision, { name: name.trim(), mapId: map.id, versionId: map.versionId }).then((answer) => answer.ok && onCreated(answer.data.sceneId))
            }}
        >
            <Input aria-label="Nome da cena" value={name} maxLength={120} disabled={actions.busy} onChange={(event) => setName(event.target.value)} />
            <MapChoice campaign={campaign} value={map?.id ?? null} onChange={setMap} />
            {map && !map.calibrated && (
                <p role="alert" className="text-sm text-amber-200">
                    Este mapa ainda não tem a grade calibrada. Calibre-o em Mapas antes de criar a cena.
                </p>
            )}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={actions.busy} onClick={onClose}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={actions.busy || !map?.calibrated || !name.trim()}>
                    Criar e preparar
                </Button>
            </div>
        </CampaignFormDialog>
    )
}

/** Mapas jogáveis do lugar. Abrir para preparar nunca muda a mesa: ativar continua em Cenas e no Escudo. */
export function PlaceScenes({ campaign, place, scenes, planned, actions, onMaps }: { campaign: Campaign; place: AtlasPlaceDto; scenes: readonly AtlasSceneDto[]; /** Do roteiro, ainda sem cena na mesa. */ planned: AtlasPlannedScene[]; actions: AtlasActions; onMaps: () => void }) {
    const { list } = useCampaignScenes(campaign, false)
    const [open, setOpen] = useState<string | null>(null)
    const [creating, create] = useState(false)
    const revision = place.master!.revision
    const linked = scenes.filter((scene) => scene.from === "atlas").map((scene) => scene.id)
    const others = (list.data?.items ?? []).filter((scene) => !linked.includes(scene.id))
    return (
        <section aria-label="Mapas jogáveis" className="space-y-2">
            <h4 className="text-xs font-semibold text-white/50">Mapas jogáveis</h4>
            {scenes.length ? (
                <ul className="space-y-1.5">
                    {scenes.map((scene) => (
                        <li key={scene.id} className="flex items-center gap-2 rounded-xl border border-white/10 p-1.5">
                            {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada */}
                            <img src={scene.thumbnailUrl} alt="" loading="lazy" className="h-10 w-14 shrink-0 rounded-md bg-black/40 object-cover" />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm text-white">{scene.name}</span>
                                {scene.from === "plan" && <span className="block text-[11px] text-white/60">Do roteiro{scene.guess && " · sugestão da IA"}</span>}
                            </span>
                            <Button size="sm" variant="outline" aria-label={`Preparar ${scene.name}`} onClick={() => setOpen(scene.id)}>
                                <Clapperboard aria-hidden /> Preparar
                            </Button>
                            {scene.from === "atlas" && (
                                <Button size="icon" variant="ghost" aria-label={`Desligar ${scene.name}`} disabled={actions.busy} onClick={() => void actions.updatePlace(place.id, revision, { sceneIds: linked.filter((id) => id !== scene.id) })}>
                                    <Unlink aria-hidden />
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-xs text-white/60">Nenhuma cena ligada a este lugar.</p>
            )}
            {planned.length > 0 && (
                <div className="space-y-1">
                    <p className="text-xs text-white/60">No roteiro, ainda sem cena na mesa:</p>
                    <ul className="space-y-0.5 text-sm text-white/80">
                        {planned.map((scene) => (
                            <li key={scene.id} className="break-words">
                                {scene.title}
                                {scene.guess && <span className="text-xs text-white/50"> · sugestão da IA</span>}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <div className="flex flex-wrap gap-2">
                {others.length > 0 && (
                    <Select value="" disabled={actions.busy} onValueChange={(sceneId) => void actions.addScene(place.id, revision, { sceneId })}>
                        <SelectTrigger aria-label="Ligar uma cena" className="h-9 min-w-36 flex-1">
                            <SelectValue placeholder="Ligar uma cena…" />
                        </SelectTrigger>
                        <SelectContent>
                            {others.map((scene) => (
                                <SelectItem key={scene.id} value={scene.id}>
                                    {scene.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )}
                <Button size="sm" variant="outline" className="h-9" disabled={actions.busy} onClick={() => create(true)}>
                    <Plus aria-hidden /> Nova cena
                </Button>
            </div>
            {creating && (
                <NewSceneDialog
                    campaign={campaign}
                    place={place}
                    actions={actions}
                    onClose={() => create(false)}
                    onCreated={(id) => {
                        create(false)
                        setOpen(id)
                    }}
                />
            )}
            {open && (
                <SceneEditorHost
                    campaign={campaign}
                    id={open}
                    close={() => setOpen(null)}
                    missing="Ligue outra cena a este lugar."
                    maps={() => {
                        setOpen(null)
                        onMaps()
                    }}
                />
            )}
        </section>
    )
}
