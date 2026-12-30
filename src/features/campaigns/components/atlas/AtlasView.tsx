"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import { Info, ListChecks, MapPinPlus, MapPinned, Route } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import { ATLAS_COLORS, ATLAS_LIMITS, MARK_SHAPE_LABELS, MARK_SHAPES, type MarkShape } from "../../atlas/constants"
import type { AtlasPoint } from "../../atlas/schema"
import { ancestorsOf, outline, trailOf } from "../../atlas/tree"
import type { AtlasMarkDto, AtlasPlaceDto } from "../../atlas/types"
import { placeImageUrl, useAtlasActions, useAtlasImageCheck, useAtlasMap, useCampaignAtlas } from "../../hooks/useCampaignAtlas"
import { usePreparationView } from "../../hooks/usePreparationTelemetry"
import { lostAccess } from "../../hooks/useCampaignWorld"
import type { AtlasAssembly } from "../../hooks/useAtlasAssembly"
import type { JournalMemberOption } from "../../journal/types"
import type { Campaign } from "../../types"
import type { PickedEntry } from "../journal/EntryPicker"
import { AtlasBreadcrumb } from "./AtlasBreadcrumb"
import { AtlasMap, type AtlasMapHandle, type MapDraft } from "./AtlasMap"
import { AtlasReview, type MapSource, type PointReview } from "./AtlasReview"
import { AtlasSkeleton, MapSkeleton } from "./AtlasSkeleton"
import { AtlasTree } from "./AtlasTree"
import { JourneyEditor, NewJourney } from "./JourneyEditor"
import { JourneyPanel } from "./JourneyPanel"
import { MarkManager } from "./MarkManager"
import { DraftBar, type DraftJob } from "./MarkTools"
import { AtlasAside, PlaceCard } from "./PlaceCard"
import { NewPlaceDialog, type NewPlace } from "./PlaceDialogs"
import { PlaceManager } from "./PlaceManager"

export interface AtlasSpot {
    /** O lugar cujo mapa está aberto. */
    atlas: string | null
    /** O registro com o cartão aberto. */
    spot: string | null
}
interface Editor {
    campaign: Campaign
    members: readonly JournalMemberOption[]
    /** A área está à vista. */
    active: boolean
    /** Leva à biblioteca de mapas. */
    onMaps: () => void
    /** A montagem pela IA (DND-155). `onAssemble`: abre a estimativa. */
    assembly: AtlasAssembly
    onAssemble: () => void
    /** Abre a página do material de onde um mapa saiu. */
    onSource: (source: MapSource) => void
}

const IMAGE_FAILED = new Error("A imagem do mapa não abriu.")

/** O mapa a abrir: o pedido, o que mostra o registro pedido ou o mais amplo. */
function openPlace(places: readonly AtlasPlaceDto[], { atlas, spot }: AtlasSpot): AtlasPlaceDto | null {
    const byId = new Map(places.map((place) => [place.id, place]))
    const asked = atlas ? byId.get(atlas) : undefined
    if (asked) return asked
    const place = spot ? places.find((other) => other.entryId === spot) : undefined
    return (place && ancestorsOf(byId, place.id).find((parent) => parent.hasMap)) ?? (place?.hasMap ? place : undefined) ?? outline(places).find((other) => other.hasMap) ?? places[0] ?? null
}

/** Atlas da campanha: lista, mapa, cartão e rotas. `editor`: as ferramentas do mestre. `as`: "Ver como jogador", só leitura. */
export function AtlasView({ campaignId, as = null, location, onGo, journey = null, editor }: { campaignId: string; as?: string | null; location: AtlasSpot; onGo: (next: Partial<AtlasSpot>) => void; /** Uma rota a mostrar no painel de rotas. */ journey?: string | null; editor?: Editor }) {
    const query = useCampaignAtlas(campaignId, as)
    const lost = query.isError && lostAccess(query.error)
    const data = lost ? undefined : query.data
    const places = useMemo(() => data?.places ?? [], [data])
    const byId = useMemo(() => new Map(places.map((place) => [place.id, place])), [places])
    const current = openPlace(places, location)
    const mapQuery = useAtlasMap(campaignId, current?.hasMap ? current.id : null, as)
    const map = mapQuery.data?.placeId === current?.id ? mapQuery.data : undefined
    const sameImage = useAtlasImageCheck(campaignId, current?.id ?? null, as)
    const actions = useAtlasActions(campaignId)

    const [mode, setMode] = useState<"map" | "list">("map")
    const [routing, setRouting] = useState(journey !== null)
    const [reviewing, setReviewing] = useState(false)
    const [askedJourney, setAskedJourney] = useState(journey)
    if (journey !== askedJourney) {
        setAskedJourney(journey)
        if (journey) {
            setRouting(true)
            setReviewing(false)
        }
    }
    const [hidden, hide] = useState<ReadonlySet<string>>(new Set())
    /** Um item sem registro do diário, ou qual dos pontos do mesmo registro. */
    const [markId, setMarkId] = useState<string | null>(null)
    const [creating, create] = useState<{ entry: PickedEntry | null } | null>(null)
    const [work, setWork] = useState<{ placeId: string; draft: MapDraft; job: DraftJob } | null>(null)

    const canvas = useRef<AtlasMapHandle>(null)

    const master = !as && data?.canEdit ? editor : undefined
    const active = master && work && work.placeId === current?.id ? work : null
    const pending = master?.assembly.data?.review ?? []
    const { spot } = location
    const selected = map?.marks.find((mark) => mark.id === markId) ?? (spot ? map?.marks.find((mark) => mark.entryId === spot) : undefined) ?? null
    const spotPlace = spot ? (places.find((place) => place.entryId === spot) ?? null) : null
    const trail = trailOf(byId, current?.id ?? null)
    const parentMap = current ? (ancestorsOf(byId, current.id).find((place) => place.hasMap) ?? null) : null

    const [src, thumbnail] = [false, true].map((small) => (current && map?.image ? placeImageUrl(campaignId, current.id, map.image.key, as, small) : null))
    const [width, height] = [map?.image?.width, map?.image?.height]
    const image = useMemo(() => (src && thumbnail && width && height ? { src, thumbnail, width, height } : null), [src, thumbnail, width, height])
    /** A imagem do mapa: `null` enquanto carrega. */
    const [drawn, setDrawn] = useState<boolean | null>(null)
    usePreparationView(editor ? "atlas" : null, {
        active: editor?.active ?? false,
        ready: Boolean(data) && (!current?.hasMap || (Boolean(map) && !image) || drawn === true),
        elements: places.length + (map?.marks.length ?? 0),
        error: query.error ?? mapQuery.error ?? (drawn === false ? IMAGE_FAILED : null),
    })
    const routes = useMemo(
        () =>
            (map?.routes ?? []).flatMap((route) => {
                const journey = data?.journeys.find((other) => other.id === route.journeyId)
                return journey && !hidden.has(journey.id) ? [{ ...route, color: journey.color, kind: journey.kind }] : []
            }),
        [data, hidden, map],
    )

    const open = (place: AtlasPlaceDto) => {
        setMarkId(null)
        setMode("map")
        onGo({ atlas: place.id, spot: null })
    }
    const show = (place: AtlasPlaceDto) => {
        setReviewing(false)
        setMarkId(null)
        setMode("map")
        // Vai ao mapa em que o lugar aparece, sem sair do atual quando ele já é este ou o contém.
        const target = trail.some((other) => other.id === place.id) ? null : ancestorsOf(byId, place.id).find((parent) => parent.hasMap)
        onGo({ spot: place.entryId, ...(target ? { atlas: target.id } : {}) })
    }
    const showStop = (entryId: string) => {
        setRouting(false)
        const place = places.find((other) => other.entryId === entryId)
        if (place) show(place)
        else onGo({ spot: entryId })
    }
    const close = () => {
        setMarkId(null)
        onGo({ spot: null })
    }
    const select = useCallback(
        (mark: AtlasMarkDto | null) => {
            setRouting(false)
            setReviewing(false)
            setMarkId(mark?.id ?? null)
            onGo({ spot: mark?.entryId ?? null })
        },
        [onGo, setMarkId, setReviewing, setRouting],
    )
    const draw = useCallback((points: AtlasPoint[]) => setWork((before) => before && { ...before, draft: { ...before.draft, points } }), [setWork])

    if (!data)
        return query.isError ? (
            <ErrorState card title={lost ? "O atlas não está mais disponível para você." : "Não foi possível carregar o atlas."} description={lost ? undefined : "Verifique a conexão e tente de novo."} onRetry={lost ? undefined : () => void query.refetch()} isRetrying={query.isFetching} />
        ) : (
            <AtlasSkeleton />
        )

    const start = (shape: MarkShape, job: DraftJob, draft: Partial<MapDraft> = {}) => {
        if (!current) return
        setRouting(false)
        setMode("map")
        setWork({ placeId: current.id, draft: { shape, points: [], color: ATLAS_COLORS[0], ...draft }, job })
    }
    /** A dúvida de um ponto vira um rascunho no mapa dela: salvar o ponto a resolve. */
    const position = (item: PointReview) => {
        setRouting(false)
        setReviewing(false)
        setMarkId(null)
        setMode("map")
        onGo({ atlas: item.placeId, spot: null })
        setWork({ placeId: item.placeId, draft: { shape: "point", points: item.point ? [item.point] : [], color: ATLAS_COLORS[0] }, job: { type: "mark", entry: { id: item.entryId, kind: "location", title: item.title }, label: "" } })
    }
    const save = async () => {
        if (!active) return
        const { draft, job, placeId } = active
        const { shape, points, color } = draft
        const journey = job.type === "trace" ? data.journeys.find((other) => other.id === job.journeyId) : null
        const answer =
            job.type === "place"
                ? await actions.createPlace({ ...job.place, point: points[0] ?? null })
                : job.type === "mark"
                  ? await actions.createMark(placeId, { shape, points, color, entryId: job.entry?.id ?? null, label: job.entry ? "" : job.label.trim() })
                  : job.type === "redraw"
                    ? await actions.updateMark(job.id, job.revision, { points })
                    : journey?.master
                      ? await actions.updateJourney(journey.id, journey.master.revision, { traces: [...journey.master.traces.filter((trace) => trace.nodeId !== placeId || trace.from !== job.from || trace.to !== job.to), { nodeId: placeId, from: job.from, to: job.to, points }] })
                      : null
        // Uma falha mantém o desenho na tela para tentar de novo.
        if (answer && !answer.ok) return
        setWork(null)
        if (job.type === "trace") setRouting(true)
    }
    const createPlace = async (place: NewPlace) => {
        const answer = await actions.createPlace(place)
        if (!answer.ok) return
        create(null)
        setMarkId(null)
        onGo(place.parentId && place.parentId === current?.id ? {} : { atlas: answer.data.id, spot: null })
    }
    const newPlace = creating && master && (
        <NewPlaceDialog
            campaignId={campaignId}
            places={places}
            parent={current?.id ?? null}
            entry={creating.entry}
            spot={current && image ? current.id : null}
            busy={actions.busy}
            onClose={() => create(null)}
            onCreate={(place) => void createPlace(place)}
            onMark={(place, name) => {
                create(null)
                start("point", { type: "place", place, name })
            }}
        />
    )

    const assembling = master?.assembly.data?.state === "running"
    const assembles = !!master?.assembly.data?.ai.text && !assembling
    const byHand = master ? { label: assembles || assembling ? "Criar à mão" : "Criar o primeiro lugar", onClick: () => create({ entry: null }) } : undefined
    if (!current && !spot)
        return (
            <>
                <EmptyState
                    card
                    icon={MapPinned}
                    title={assembling ? "O atlas está sendo montado" : "O atlas ainda está em branco"}
                    description={!master ? "Os lugares aparecem aqui quando o mestre os revelar." : assembling ? "Os primeiros lugares aparecem aqui em instantes." : assembles ? "A IA organiza os lugares que você já aprovou, com os mapas dos materiais. Só você vê, até liberar." : "Crie o primeiro lugar, como a região onde a história começa, e escolha o mapa dele."}
                    action={assembles ? { label: "Montar atlas com IA", onClick: master!.onAssemble } : byHand}
                    secondaryAction={assembles ? byHand && { ...byHand, variant: "outline" } : undefined}
                />
                {newPlace}
            </>
        )

    const toReview = new Set(pending.flatMap((item) => ("entryId" in item ? [item.entryId] : [])))
    const markTools = master && selected && !active && (
        <MarkManager
            key={`${selected.id}:${selected.master?.label}`}
            mark={selected}
            members={master.members}
            actions={actions}
            onRedraw={() => start(selected.shape, { type: "redraw", id: selected.id, revision: selected.master!.revision }, { color: selected.color, points: selected.shape === "path" || selected.shape === "area" ? selected.points : [] })}
            onRemoved={close}
        />
    )
    const aside = active ? null : reviewing && master && pending.length ? (
        <AtlasAside label="Revisão do atlas" title="Para revisar" subtitle="O que a IA não decidiu sozinha" onClose={() => setReviewing(false)}>
            <AtlasReview items={pending} places={places} assembly={master.assembly} onShow={show} onPosition={position} onSource={master.onSource} />
        </AtlasAside>
    ) : routing ? (
        <JourneyPanel
            asked={journey}
            journeys={data.journeys}
            hidden={hidden}
            onToggle={(id) =>
                hide((before) => {
                    const next = new Set(before)
                    if (!next.delete(id)) next.add(id)
                    return next
                })
            }
            onStop={showStop}
            onClose={() => setRouting(false)}
            header={master && <NewJourney actions={actions} />}
            editor={
                master &&
                ((journey) => (
                    <JourneyEditor
                        key={`${journey.id}:${journey.name}`}
                        campaignId={campaignId}
                        journey={journey}
                        places={places}
                        members={master.members}
                        route={map?.routes.find((route) => route.journeyId === journey.id) ?? null}
                        actions={actions}
                        onStop={showStop}
                        onTrace={(from, to) => start("path", { type: "trace", journeyId: journey.id, from, to }, { color: journey.color, points: journey.master?.traces.find((trace) => trace.nodeId === current?.id && trace.from === from && trace.to === to)?.points ?? [] })}
                    />
                ))
            }
        />
    ) : spot ? (
        <PlaceCard key={spot} campaignId={campaignId} entryId={spot} as={as} title={spotPlace?.title ?? selected?.title ?? "Registro"} place={spotPlace} places={places} current={current?.id ?? null} onShow={show} onOpen={open} onClose={close}>
            {master &&
                ((card) => (
                    <>
                        {markTools}
                        {spotPlace ? (
                            <PlaceManager
                                key={`${spotPlace.id}:${spotPlace.title}`}
                                campaign={master.campaign}
                                place={spotPlace}
                                places={places}
                                card={card}
                                members={master.members}
                                actions={actions}
                                onMaps={master.onMaps}
                                onMark={image && !selected && spotPlace.id !== current?.id ? () => start("point", { type: "mark", entry: { id: spotPlace.entryId, kind: "location", title: spotPlace.title }, label: "" }) : null}
                                onRemoved={close}
                            />
                        ) : (
                            card?.entry.kind === "location" && (
                                <div className="space-y-2 border-t border-white/10 pt-3 text-sm">
                                    <p className="text-white/70">Este local ainda não está no atlas.</p>
                                    <Button size="sm" disabled={actions.busy} onClick={() => create({ entry: { id: card.entry.id, kind: "location", title: card.entry.title } })}>
                                        <MapPinPlus aria-hidden /> Colocar no atlas
                                    </Button>
                                </div>
                            )
                        )}
                    </>
                ))}
        </PlaceCard>
    ) : selected ? (
        <AtlasAside key={selected.id} label="Item do mapa" title={selected.title || MARK_SHAPE_LABELS[selected.shape]} subtitle={MARK_SHAPE_LABELS[selected.shape]} onClose={close}>
            {markTools}
        </AtlasAside>
    ) : null

    return (
        <div className="@container space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <AtlasBreadcrumb trail={trail} onOpen={open} />
                <OptionTabs
                    size="xs"
                    className="@3xl:hidden"
                    aria-label="Mostrar"
                    options={[
                        { value: "map", label: "Mapa" },
                        { value: "list", label: "Lista" },
                    ]}
                    value={mode}
                    onChange={(next) => {
                        setMode(next)
                        // A folha do cartão cobriria a lista.
                        if (next !== "list") return
                        setReviewing(false)
                        setRouting(false)
                        close()
                    }}
                />
                {current && (
                    <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                            setRouting(false)
                            setReviewing(false)
                            setMarkId(null)
                            onGo({ spot: current.entryId })
                        }}
                    >
                        <Info aria-hidden /> Sobre o lugar
                    </Button>
                )}
                {(master || data.journeys.length > 0) && (
                    <Button
                        size="sm"
                        variant="outline"
                        aria-pressed={routing}
                        onClick={() => {
                            setReviewing(false)
                            setRouting(!routing)
                        }}
                    >
                        <Route aria-hidden /> Rotas
                    </Button>
                )}
                {pending.length > 0 && (
                    <Button
                        size="sm"
                        variant="outline"
                        className="border-sky-400/40 text-sky-100"
                        aria-pressed={reviewing}
                        disabled={!!active}
                        onClick={() => {
                            setMode("map")
                            setRouting(false)
                            setReviewing(!reviewing)
                        }}
                    >
                        <ListChecks aria-hidden /> {pending.length} para revisar
                    </Button>
                )}
                {master && (
                    <>
                        {image && (
                            <GlassDropdownMenu>
                                <GlassDropdownMenuTrigger asChild>
                                    <Button size="sm" variant="outline" disabled={!!active}>
                                        <MapPinPlus aria-hidden /> Marcar
                                    </Button>
                                </GlassDropdownMenuTrigger>
                                <GlassDropdownMenuContent align="end">
                                    {MARK_SHAPES.map((shape) => (
                                        <GlassDropdownMenuItem key={shape} onSelect={() => start(shape, { type: "mark", entry: null, label: "" })}>
                                            {MARK_SHAPE_LABELS[shape]}
                                        </GlassDropdownMenuItem>
                                    ))}
                                </GlassDropdownMenuContent>
                            </GlassDropdownMenu>
                        )}
                        <Button size="sm" disabled={!!active} onClick={() => create({ entry: null })}>
                            <MapPinPlus aria-hidden /> Novo lugar
                        </Button>
                    </>
                )}
            </div>
            {active && <DraftBar campaignId={campaignId} draft={active.draft} job={active.job} busy={actions.busy} onJob={(job) => setWork({ ...active, job })} onColor={(color) => setWork({ ...active, draft: { ...active.draft, color } })} onCenter={() => {
                const at = canvas.current?.center()
                if (at) draw(active.draft.shape === "point" || active.draft.shape === "label" ? [at] : [...active.draft.points, at].slice(0, ATLAS_LIMITS.points))
            }} onUndo={() => draw(active.draft.points.slice(0, -1))} onCancel={() => setWork(null)} onSave={() => void save()} />}
            <div className={cn("relative grid h-[70dvh] min-h-96 grid-rows-[minmax(0,1fr)] gap-3 overflow-hidden @3xl:grid-cols-[14rem_minmax(0,1fr)]", aside && "@5xl:grid-cols-[14rem_minmax(0,1fr)_20rem]")}>
                <div className={cn("min-h-0 @3xl:block", mode === "map" && "hidden")}>
                    <AtlasTree
                        places={places}
                        current={current?.id ?? null}
                        spot={spot}
                        review={toReview}
                        onShow={(place) => {
                            setRouting(false)
                            show(place)
                        }}
                        onOpen={open}
                    />
                </div>
                <div className={cn("min-h-0 min-w-0 @3xl:block", mode === "list" && "hidden")}>
                    {current && image && map ? (
                        <AtlasMap ref={canvas} key={`${current.id}:${image.src}`} campaignId={campaignId} map={map} image={image} routes={routes} selected={selected} places={places} parent={parentMap} draft={active?.draft ?? null} onDraft={draw} onSelect={select} onOpen={open} onDrawn={setDrawn} refresh={() => sameImage(map.image?.key)} />
                    ) : current?.hasMap && mapQuery.isError ? (
                        <ErrorState card title="Não foi possível carregar este mapa." description="Os lugares continuam na lista." onRetry={() => void mapQuery.refetch()} isRetrying={mapQuery.isFetching} />
                    ) : current?.hasMap && !map ? (
                        <MapSkeleton />
                    ) : (
                        <EmptyState card icon={MapPinned} title={current ? `${current.title} ainda não tem mapa` : "Nenhum mapa aberto"} description={master ? "Escolha uma imagem da biblioteca ou envie uma nova." : "Os lugares e os registros continuam na lista."} action={master && current ? { label: "Escolher o mapa", onClick: () => onGo({ spot: current.entryId }) } : undefined} />
                    )}
                </div>
                {aside}
            </div>
            {newPlace}
        </div>
    )
}
