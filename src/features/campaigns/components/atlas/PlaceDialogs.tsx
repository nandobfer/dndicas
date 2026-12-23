"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { CampaignFormDialog } from "@/features/campaign-shared/components/CampaignFormDialog"
import { ATLAS_LEVEL_LABELS, ATLAS_LEVELS, ATLAS_LIMITS, type AtlasLevel } from "../../atlas/constants"
import { scalePoints } from "../../atlas/geometry"
import type { PlaceInput } from "../../atlas/schema"
import { ancestorsOf, outline } from "../../atlas/tree"
import type { AtlasPlaceDto } from "../../atlas/types"
import { useAtlasMap, type AtlasActions } from "../../hooks/useCampaignAtlas"
import { useMapItem } from "../../hooks/useCampaignMaps"
import type { MapItem } from "../../maps/schema"
import type { Campaign } from "../../types"
import { EntryPicker, type PickedEntry } from "../journal/EntryPicker"
import { CorrectMapDialog } from "../preparation/scene-prep/CorrectMapDialog"
import { MapChoice } from "./MapChoice"

const NONE = "nenhum"

export function LevelSelect({ value, disabled, onChange }: { value: AtlasLevel | null; disabled?: boolean; onChange: (level: AtlasLevel | null) => void }) {
    return (
        <Select value={value ?? NONE} disabled={disabled} onValueChange={(next) => onChange(next === NONE ? null : (next as AtlasLevel))}>
            <SelectTrigger aria-label="Nível" className="h-9 w-full">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NONE}>Sem nível</SelectItem>
                {ATLAS_LEVELS.map((level) => (
                    <SelectItem key={level} value={level}>
                        {ATLAS_LEVEL_LABELS[level]}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

/** Onde o lugar fica. `of`: o próprio lugar, que não pode ir para dentro dele mesmo. */
export function ParentSelect({ places, of, value, disabled, onChange }: { places: readonly AtlasPlaceDto[]; of?: string; value: string | null; disabled?: boolean; onChange: (id: string | null) => void }) {
    const byId = new Map(places.map((place) => [place.id, place]))
    const options = outline(places).filter((place) => !of || (place.id !== of && !ancestorsOf(byId, place.id).some((parent) => parent.id === of)))
    return (
        <Select value={value ?? NONE} disabled={disabled} onValueChange={(next) => onChange(next === NONE ? null : next)}>
            <SelectTrigger aria-label="Fica em" className="h-9 w-full">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NONE}>Nenhum: é o mapa mais amplo</SelectItem>
                {options.map((place) => (
                    <SelectItem key={place.id} value={place.id}>
                        {place.title}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

export type NewPlace = Pick<PlaceInput, "entryId" | "title" | "parentId" | "level">

/** Lugar novo: um local do diário ou um nome, que vira um local só do mestre. `spot`: o mapa aberto, onde o ponto pode ser marcado em seguida. */
export function NewPlaceDialog({ campaignId, places, parent, entry: initial = null, spot, busy, onClose, onCreate, onMark }: { campaignId: string; places: readonly AtlasPlaceDto[]; parent: string | null; entry?: PickedEntry | null; spot: string | null; busy: boolean; onClose: () => void; onCreate: (place: NewPlace) => void; onMark: (place: NewPlace, name: string) => void }) {
    const [from, setFrom] = useState<"new" | "journal">(initial ? "journal" : "new")
    const [title, setTitle] = useState("")
    const [entry, setEntry] = useState(initial)
    const [level, setLevel] = useState<AtlasLevel | null>(null)
    const [inside, setInside] = useState(parent)
    const name = from === "journal" ? entry?.title : title.trim()
    const place: NewPlace = { ...(from === "journal" ? { entryId: entry?.id } : { title: title.trim() }), parentId: inside, level }
    const marks = !!inside && inside === spot
    return (
        <CampaignFormDialog
            open
            onOpenChange={(open) => !open && !busy && onClose()}
            title="Novo lugar"
            description="O lugar nasce só para o mestre. Você decide depois o que os jogadores veem."
            onSubmit={(event) => {
                event.preventDefault()
                // O formulário fica num portal: o envio não pode subir para outro formulário.
                event.stopPropagation()
                if (!name || busy) return
                if (marks) onMark(place, name)
                else onCreate(place)
            }}
        >
            <div className="space-y-3">
                <OptionTabs aria-label="De onde vem o lugar" options={[{ value: "new", label: "Nome novo" }, { value: "journal", label: "Local do diário" }]} value={from} onChange={setFrom} disabled={busy} />
                {from === "new" ? <Input autoFocus aria-label="Nome do lugar" placeholder="Ex.: Taverna do Javali" value={title} maxLength={ATLAS_LIMITS.name} disabled={busy} onChange={(event) => setTitle(event.target.value)} /> : <EntryPicker campaignId={campaignId} kinds={["location"]} exclude={places.map((other) => other.entryId)} value={entry} onChange={setEntry} placeholder="Busque o local pelo nome…" />}
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                        <p className="text-xs font-semibold text-white/50">Fica em</p>
                        <ParentSelect places={places} value={inside} disabled={busy} onChange={setInside} />
                    </div>
                    <div className="space-y-1">
                        <p className="text-xs font-semibold text-white/50">Nível (opcional)</p>
                        <LevelSelect value={level} disabled={busy} onChange={setLevel} />
                    </div>
                </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                    Cancelar
                </Button>
                {marks && (
                    <Button type="button" variant="outline" disabled={busy || !name} onClick={() => onCreate(place)}>
                        Criar sem marcar
                    </Button>
                )}
                <Button type="submit" disabled={busy || !name}>
                    {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
                    {marks ? "Marcar no mapa" : "Criar lugar"}
                </Button>
            </div>
        </CampaignFormDialog>
    )
}

/** Onde cada item vai ficar na imagem nova, em proporção. Só as marcas do mestre aparecem; nada foi salvo ainda. */
function ResizePreview({ campaignId, place, map }: { campaignId: string; place: AtlasPlaceDto; map: MapItem }) {
    const { data } = useAtlasMap(campaignId, place.id, null)
    const radius = Math.max(map.width, map.height) / 90
    return (
        <svg viewBox={`0 0 ${map.width} ${map.height}`} role="img" aria-label={`${data?.marks.length ?? 0} itens sobre a imagem nova`} className="max-h-[50dvh] w-full rounded-xl bg-slate-950">
            <image href={map.image} width={map.width} height={map.height} />
            {data?.image &&
                data.marks.map((mark) => {
                    const points = scalePoints(mark.points, data.image!, map)
                    const path = points.map(({ x, y }) => `${x},${y}`).join(" ")
                    if (mark.shape === "area") return <polygon key={mark.id} points={path} fill={mark.color} fillOpacity={0.3} stroke={mark.color} strokeWidth={radius / 3} />
                    if (mark.shape === "path") return <polyline key={mark.id} points={path} fill="none" stroke={mark.color} strokeWidth={radius / 2} />
                    return (
                        <circle key={mark.id} cx={points[0]!.x} cy={points[0]!.y} r={radius} fill={mark.color} stroke="#020617" strokeWidth={radius / 4}>
                            <title>{mark.title}</title>
                        </circle>
                    )
                })}
        </svg>
    )
}

/** Escolhe ou troca a imagem do lugar. Se ela tem outras medidas, o mestre confere as marcas antes de salvar. */
export function PlaceMapDialog({ campaign, place, actions, onClose }: { campaign: Campaign; place: AtlasPlaceDto; actions: AtlasActions; onClose: () => void }) {
    const master = place.master!
    const [map, setMap] = useState<MapItem | null>(null)
    const [resized, setResized] = useState(false)
    const save = async (adjust: boolean) => {
        if (!map) return
        const answer = await actions.updatePlace(place.id, master.revision, { map: { mapId: map.id, versionId: map.versionId, adjust } })
        if (answer.ok) onClose()
        else if (answer.code === "MAP_RESIZED") setResized(true)
    }
    return (
        <CampaignFormDialog
            open
            full
            onOpenChange={(open) => !open && !actions.busy && onClose()}
            title={resized ? "Confira os itens na imagem nova" : `Mapa de ${place.title}`}
            description={resized ? "A imagem tem outras medidas ou outro enquadramento. Os itens foram levados em proporção; os que saírem do lugar podem ser movidos depois." : "Os jogadores não recebem esta imagem: a deles é escolhida à parte."}
            onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                void save(resized)
            }}
        >
            {resized && map ? <ResizePreview campaignId={campaign.id} place={place} map={map} /> : <MapChoice campaign={campaign} value={map?.id ?? null} onChange={setMap} />}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={actions.busy} onClick={() => (resized ? setResized(false) : onClose())}>
                    {resized ? "Voltar" : "Cancelar"}
                </Button>
                <Button type="submit" disabled={actions.busy || !map}>
                    {resized ? "Salvar com os itens assim" : "Usar este mapa"}
                </Button>
            </div>
        </CampaignFormDialog>
    )
}

/** Confere, cobre segredos e escolhe a imagem dos jogadores. Nenhuma cena vem marcada para trocar de imagem. */
export function PlayerImageDialog({ campaign, place, actions, onClose }: { campaign: Campaign; place: AtlasPlaceDto; actions: AtlasActions; onClose: () => void }) {
    const { map, playerVersionId } = place.master!
    const query = useMapItem(campaign, map!.id)
    if (query.isError && !query.data) return <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title="Não foi possível abrir o mapa." description="Verifique a conexão e tente de novo." confirmLabel="Tentar de novo" onConfirm={() => void query.refetch()} />
    if (!query.data) return null
    return (
        <CorrectMapDialog
            campaignId={campaign.id}
            map={query.data}
            keepScenes
            onSaved={(versionId) => {
                if (versionId !== playerVersionId) void actions.updatePlace(place.id, place.master!.revision, { playerVersionId: versionId })
            }}
            onClose={onClose}
        />
    )
}
