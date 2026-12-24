"use client"

import { useState } from "react"
import { ArrowDown, ArrowUp, ImageOff, ImagePlus, MapPinPlus, ShieldCheck, Trash2, TriangleAlert, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { ATLAS_LIMITS } from "../../atlas/constants"
import type { AtlasCardDto, AtlasPlaceDto, PlayerImage } from "../../atlas/types"
import type { AtlasActions } from "../../hooks/useCampaignAtlas"
import type { JournalMemberOption } from "../../journal/types"
import type { Campaign } from "../../types"
import { EntryPicker, type PickedEntry } from "../journal/EntryPicker"
import { GeneratePlaceMap } from "./GeneratePlaceMap"
import { LevelSelect, ParentSelect, PlaceMapDialog, PlayerImageDialog } from "./PlaceDialogs"
import { PlaceScenes } from "./PlaceScenes"
import { VisibilityField } from "./VisibilityField"

const PLAYER_IMAGE: Record<PlayerImage, string> = {
    none: "Os jogadores ainda não têm uma imagem deste lugar.",
    unchecked: "A imagem escolhida não foi conferida: os jogadores não a recebem.",
    master: "A imagem escolhida está marcada como “Só mestre”: os jogadores não a recebem.",
    players: "Os jogadores que veem este lugar recebem a imagem conferida.",
}

function PersonForm({ campaignId, entryId, linked, actions }: { campaignId: string; entryId: string; linked: readonly string[]; actions: AtlasActions }) {
    const [person, setPerson] = useState<PickedEntry | null>(null)
    const [role, setRole] = useState("")
    return (
        <section aria-label="Ligar alguém a este lugar" className="space-y-1.5">
            <h4 className="text-xs font-semibold text-white/50">Ligar alguém a este lugar</h4>
            <EntryPicker campaignId={campaignId} kinds={["npc", "character"]} exclude={[...linked]} value={person} onChange={setPerson} placeholder="Busque o NPC pelo nome…" />
            {person && (
                <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault()
                        void actions.linkPerson(entryId, { entryId: person.id, label: role.trim() }).then((answer) => {
                            if (!answer.ok) return
                            setPerson(null)
                            setRole("")
                        })
                    }}
                >
                    <Input aria-label="Papel no lugar" placeholder="Papel, ex.: Dono" value={role} maxLength={80} onChange={(event) => setRole(event.target.value)} />
                    <Button type="submit" size="sm" className="h-9" disabled={actions.busy}>
                        <UserPlus aria-hidden /> Ligar
                    </Button>
                </form>
            )}
        </section>
    )
}

const tracesLost = (total: number) => (total ? [`${total} ${total === 1 ? "traçado de viagem desenhado neste mapa será apagado" : "traçados de viagem desenhados neste mapa serão apagados"}; as viagens e as paradas continuam`] : [])

/** Tudo o que o mestre muda num lugar. Cada ação é gravada na hora, com a revisão que ele viu. */
export function PlaceManager({ campaign, place, places, card, members, actions, onMaps, onMark, onRemoved }: { campaign: Campaign; place: AtlasPlaceDto; places: readonly AtlasPlaceDto[]; card: AtlasCardDto | null; members: readonly JournalMemberOption[]; actions: AtlasActions; onMaps: () => void; /** Marcar no mapa aberto; `null`: já está marcado ou não cabe nele. */ onMark: (() => void) | null; onRemoved: () => void }) {
    const master = place.master!
    const [title, setTitle] = useState(place.title)
    const [dialog, show] = useState<"map" | "players" | "drop-map" | "remove" | null>(null)
    const siblings = places.filter((other) => other.parentId === place.parentId)
    const index = siblings.findIndex((other) => other.id === place.id)
    const { busy } = actions
    const save = (changes: Parameters<AtlasActions["updatePlace"]>[2]) => actions.updatePlace(place.id, master.revision, changes)
    const close = () => show(null)
    const { map } = master
    const suggested = card?.master?.suggestedMap
    return (
        <section aria-label="Editar lugar" className="space-y-4 border-t border-white/10 pt-3">
            <h4 className="text-sm font-semibold text-white">Editar lugar</h4>
            {(master.missing || master.entryHidden) && (
                <p className="flex gap-2 text-xs text-amber-200">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    {master.missing ? "O registro do diário foi excluído: os jogadores não veem este lugar. Restaure-o no diário ou tire o lugar do atlas." : "O registro do diário está oculto para quem veria este lugar. Libere-o no diário para que ele apareça."}
                </p>
            )}
            <VisibilityField label="Quem vê este lugar" value={master.visibility} members={members} disabled={busy} onChange={(visibility) => void save({ visibility })} />
            {onMark && (
                <Button size="sm" variant="outline" disabled={busy} onClick={onMark}>
                    <MapPinPlus aria-hidden /> Marcar neste mapa
                </Button>
            )}
            {!master.missing && (
                <form
                    className="space-y-1"
                    onSubmit={(event) => {
                        event.preventDefault()
                        if (title.trim()) void save({ title: title.trim() })
                    }}
                >
                    <div className="flex gap-2">
                        <Input aria-label="Nome do lugar" value={title} maxLength={ATLAS_LIMITS.name} onChange={(event) => setTitle(event.target.value)} />
                        <Button type="submit" size="sm" variant="outline" className="h-9" disabled={busy || !title.trim() || title.trim() === place.title}>
                            Renomear
                        </Button>
                    </div>
                    <p className="text-xs text-white/50">O nome também muda no diário.</p>
                </form>
            )}
            <div className="space-y-1">
                <p className="text-xs font-semibold text-white/50">Nível</p>
                <LevelSelect value={place.level} disabled={busy} onChange={(level) => void save({ level })} />
            </div>
            <div className="space-y-1">
                <p className="text-xs font-semibold text-white/50">Fica em</p>
                <ParentSelect places={places} of={place.id} value={place.parentId} disabled={busy} onChange={(parentId) => void save({ parentId })} />
                {siblings.length > 1 && (
                    <div className="flex items-center gap-1 text-xs text-white/60">
                        Ordem na lista: {index + 1} de {siblings.length}
                        <Button size="icon" variant="ghost" aria-label="Subir na lista" disabled={busy || index < 1} onClick={() => void save({ index: index - 1 })}>
                            <ArrowUp aria-hidden />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label="Descer na lista" disabled={busy || index === siblings.length - 1} onClick={() => void save({ index: index + 1 })}>
                            <ArrowDown aria-hidden />
                        </Button>
                    </div>
                )}
            </div>
            <section aria-label="Mapa interno" className="space-y-2">
                <h4 className="text-xs font-semibold text-white/50">Mapa interno</h4>
                <p className="text-xs text-white/70">{map ? `Imagem do mestre: ${map.name}${map.archived ? " (arquivado)" : ""}.` : "Sem imagem: o lugar aparece só na lista e no cartão."}</p>
                <div className="flex flex-wrap gap-2">
                    {!map && suggested && (
                        <Button size="sm" disabled={busy} onClick={() => void save({ map: { mapId: suggested.id, versionId: suggested.versionId } })}>
                            <ImagePlus aria-hidden /> Usar “{suggested.name}”, do diário
                        </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => show("map")}>
                        <ImagePlus aria-hidden /> {map ? "Trocar imagem" : "Escolher imagem"}
                    </Button>
                    {card?.master && <GeneratePlaceMap campaign={campaign} place={place} brief={card.master.brief} actions={actions} />}
                    {map && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => show("drop-map")}>
                            <ImageOff aria-hidden /> Tirar imagem
                        </Button>
                    )}
                </div>
                {map && (
                    <div className="space-y-2 rounded-xl border border-white/10 p-2.5">
                        <p className="text-xs text-white/80" role="status">
                            {PLAYER_IMAGE[master.playerImage]}
                        </p>
                        <p className="text-xs text-white/50">O que está desenhado na própria imagem não se esconde sozinho: cubra nomes, passagens e lugares secretos antes de liberar.</p>
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="outline" disabled={busy || map.archived} onClick={() => show("players")}>
                                <ShieldCheck aria-hidden /> Conferir e cobrir segredos
                            </Button>
                            {master.playerVersionId !== map.versionId && (
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ playerVersionId: map.versionId })}>
                                    Usar a do mestre
                                </Button>
                            )}
                            {master.playerVersionId && (
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ playerVersionId: null })}>
                                    Tirar dos jogadores
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </section>
            <PlaceScenes campaign={campaign} place={place} scenes={card?.master?.scenes ?? []} planned={card?.master?.planned ?? []} actions={actions} onMaps={onMaps} />
            {!master.missing && <PersonForm campaignId={campaign.id} entryId={place.entryId} linked={(card?.npcs ?? []).map((npc) => npc.id)} actions={actions} />}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => show("remove")}>
                <Trash2 aria-hidden /> Tirar do atlas
            </Button>
            {dialog === "map" && <PlaceMapDialog campaign={campaign} place={place} actions={actions} onClose={close} />}
            {dialog === "players" && map && <PlayerImageDialog campaign={campaign} place={place} actions={actions} onClose={close} />}
            <ConfirmDialog open={dialog === "drop-map"} onOpenChange={(open) => !open && close()} title="Tirar a imagem deste lugar?" description="O mapa continua na biblioteca. Se houver itens marcados nele, apague-os antes ou troque a imagem por outra." items={tracesLost(master.traces)} confirmLabel="Tirar imagem" variant="destructive" pending={busy} onConfirm={() => void save({ map: null, traces: master.traces }).then((answer) => answer.ok && close())} />
            <ConfirmDialog
                open={dialog === "remove"}
                onOpenChange={(open) => !open && close()}
                title={`Tirar ${place.title} do atlas?`}
                description="O registro continua no diário, os mapas na biblioteca e as cenas na mesa. Os lugares que estão nele sobem um nível."
                items={[...(master.marks ? [`${master.marks} ${master.marks === 1 ? "item marcado" : "itens marcados"} neste mapa`] : []), ...tracesLost(master.traces), ...(master.scenes ? [`${master.scenes} ${master.scenes === 1 ? "cena deixa" : "cenas deixam"} de estar ${master.scenes === 1 ? "ligada" : "ligadas"} a ele`] : [])]}
                confirmLabel="Tirar do atlas"
                variant="destructive"
                pending={busy}
                onConfirm={() => void actions.removePlace(place.id, master.revision, { marks: master.marks, traces: master.traces }).then((answer) => answer.ok && onRemoved())}
            />
        </section>
    )
}
