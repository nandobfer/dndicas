"use client"

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { LogIn, LogOut, Maximize, ZoomIn, ZoomOut } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { clampCenter, ZOOM_ENTER, ZOOM_LEAVE } from "../../atlas/camera"
import type { MarkShape } from "../../atlas/constants"
import { markAt } from "../../atlas/geometry"
import type { AtlasPoint } from "../../atlas/schema"
import type { AtlasMapDto, AtlasMarkDto, AtlasPlaceDto } from "../../atlas/types"
import { fitToViewport, type Camera } from "../../maps/geometry"
import { initialGrid, type Grid } from "../../maps/schema"
import type { Frame } from "../../maps/renderer"
import { MapViewport, type Control } from "../maps/MapViewport"
import { drawAtlas, type AtlasDrawing } from "./atlas-layer"
import { AtlasPins, type PinsHandle } from "./AtlasPins"
import { useAtlasCamera } from "./use-atlas-camera"
import { useMarkDraft } from "./use-mark-draft"

const GRID: Grid = { ...initialGrid, enabled: false }
const nothing = () => undefined

export interface MapDraft {
    shape: MarkShape
    points: AtlasPoint[]
    color: string
}

export interface AtlasMapHandle {
    /** O ponto da imagem no meio da tela. */
    center: () => AtlasPoint | null
}

/** O mapa de um lugar: imagem, marcas, rotas e as ofertas de entrar e voltar que surgem com o zoom. */
export function AtlasMap({
    campaignId,
    map,
    image,
    routes,
    selected,
    places,
    parent,
    draft,
    onDraft,
    onSelect,
    onOpen,
    onDrawn,
    refresh,
    ref,
}: {
    campaignId: string
    map: AtlasMapDto
    image: { src: string; thumbnail: string; width: number; height: number }
    routes: AtlasDrawing["routes"]
    selected: AtlasMarkDto | null
    places: readonly AtlasPlaceDto[]
    /** O mapa de quem contém este lugar. */
    parent: AtlasPlaceDto | null
    draft: MapDraft | null
    onDraft: (points: AtlasPoint[]) => void
    onSelect: (mark: AtlasMarkDto | null) => void
    onOpen: (place: AtlasPlaceDto) => void
    /** A imagem apareceu, ou falhou. Precisa ser estável. */
    onDrawn: (drawn: boolean) => void
    /** Consulta o mapa de novo e diz se a imagem continua a mesma. */
    refresh: () => Promise<boolean>
    ref?: Ref<AtlasMapHandle>
}) {
    const reduced = useReducedMotion()
    const pins = useRef<PinsHandle>(null)
    const viewport = useRef<Control | null>(null)
    const camera = useRef<Camera | null>(null)
    const zoomLabel = useRef<HTMLButtonElement>(null)
    const coords = useRef<HTMLSpanElement>(null)
    const [offer, setOffer] = useState<{ place: AtlasPlaceDto; way: "in" | "out" } | null>(null)
    const { control, setControl, remember, reveal } = useAtlasCamera(campaignId, map.placeId, image)
    useImperativeHandle(ref, () => ({
        center: () => (control ? clampCenter(control.toWorld({ x: control.element().clientWidth / 2, y: control.element().clientHeight / 2 }), image) : null),
    }))
    const inside = useMemo(() => new Map(places.filter((place) => place.hasMap && place.id !== map.placeId).map((place) => [place.entryId, place])), [places, map.placeId])
    const insideIds = useMemo(() => new Set(inside.keys()), [inside])
    const marks = map.marks

    /** O que o próximo quadro desenha, sem registrar a camada de novo. */
    const drawing = useRef<AtlasDrawing>({ marks, selected: null, routes, draft })
    const offers = useRef<(frame: Pick<Frame, "camera" | "view">) => void>(nothing)
    useEffect(() => {
        drawing.current = { marks, selected: selected?.id ?? null, routes, draft }
        offers.current = ({ camera: at, view }) => {
            const zoom = at.zoom / fitToViewport(view, image).zoom
            const middle = { x: (view.width / 2 - at.x) / at.zoom, y: (view.height / 2 - at.y) / at.zoom }
            const reach = Math.min(view.width, view.height) / 4 / at.zoom
            const near = zoom >= ZOOM_ENTER && !draft ? marks.find((mark) => mark.shape === "point" && mark.entryId && inside.has(mark.entryId) && Math.hypot(mark.points[0]!.x - middle.x, mark.points[0]!.y - middle.y) <= reach) : undefined
            const place = near ? inside.get(near.entryId!)! : zoom <= ZOOM_LEAVE && !draft ? parent : null
            setOffer((known) => (known?.place.id === place?.id ? known : place ? { place, way: near ? "in" : "out" } : null))
        }
        control?.invalidate()
    }, [control, draft, image, inside, marks, parent, routes, selected])

    useEffect(() => {
        if (!control) return
        return control.register("tools", (ctx, frame) => {
            drawAtlas(ctx, frame, drawing.current)
            pins.current?.place(frame.camera)
            offers.current(frame)
            remember(frame.camera, frame.view)
        })
    }, [control, remember])

    useMarkDraft(control, draft, image, onDraft)

    const drafting = !!draft
    useEffect(() => {
        if (!control || drafting) return
        const canvas = control.element()
        let down = { x: 0, y: 0 }
        const press = (event: PointerEvent) => {
            down = { x: event.clientX, y: event.clientY }
        }
        const click = (event: MouseEvent) => {
            if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return
            onSelect(markAt(marks, control.toWorldClient(event.clientX, event.clientY), 12 / control.camera().zoom))
        }
        canvas.addEventListener("pointerdown", press)
        canvas.addEventListener("click", click)
        return () => {
            canvas.removeEventListener("pointerdown", press)
            canvas.removeEventListener("click", click)
        }
    }, [control, drafting, marks, onSelect])

    const target = selected?.points[0]
    const [x, y] = [target?.x, target?.y]
    useEffect(() => {
        if (x !== undefined && y !== undefined) reveal({ x, y })
    }, [reveal, selected?.id, x, y])

    // A roda sobre um ponto também aproxima o mapa.
    const shell = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const element = shell.current
        if (!element || !control) return
        const wheel = (event: WheelEvent) => {
            if (!(event.target as Element).closest("[aria-label='Itens do mapa']")) return
            event.preventDefault()
            control.element().dispatchEvent(new WheelEvent("wheel", { deltaY: event.deltaY, deltaMode: event.deltaMode, clientX: event.clientX, clientY: event.clientY, cancelable: true }))
        }
        element.addEventListener("wheel", wheel, { passive: false })
        return () => element.removeEventListener("wheel", wheel)
    }, [control])

    const preview = useMemo(() => ({ image: image.src, thumbnail: image.thumbnail, width: image.width, height: image.height, grid: GRID }), [image])
    const attach = useCallback((next: Control | null) => setControl(next), [setControl])
    return (
        <motion.div ref={shell} initial={{ opacity: 0, scale: reduced ? 1 : 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduced ? 0 : 0.2, ease: "easeOut" }} className="relative flex h-full min-h-0 min-w-0">
            <MapViewport map={preview} tool={draft ? "select" : "move"} grid={GRID} change={nothing} control={viewport} camera={camera} zoom={zoomLabel} coords={coords} onControl={attach} ready={onDrawn} refresh={refresh} dice={<AtlasPins ref={pins} marks={marks} selected={selected?.id ?? null} inside={insideIds} disabled={drafting} onSelect={onSelect} />} />
            <div role="group" aria-label="Zoom do mapa" className="absolute left-2 top-2 z-10 flex flex-col gap-1 rounded-lg border border-white/10 bg-slate-950/80 p-1 backdrop-blur">
                <Button size="icon" variant="ghost" aria-label="Aproximar" onClick={() => control?.zoom(1.4)}>
                    <ZoomIn aria-hidden />
                </Button>
                <Button size="icon" variant="ghost" aria-label="Afastar" onClick={() => control?.zoom(1 / 1.4)}>
                    <ZoomOut aria-hidden />
                </Button>
                <Button size="icon" variant="ghost" aria-label="Ver o mapa inteiro" onClick={() => control?.fit()}>
                    <Maximize aria-hidden />
                </Button>
            </div>
            <AnimatePresence>
                {offer && (
                    <motion.div key={offer.place.id} initial={{ opacity: 0, y: reduced ? 0 : -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="absolute inset-x-14 top-3 z-10 flex justify-center">
                        <Button size="sm" className="max-w-full shadow-xl" onClick={() => onOpen(offer.place)}>
                            {offer.way === "in" ? <LogIn aria-hidden /> : <LogOut aria-hidden />}
                            <span className="truncate">{offer.way === "in" ? `Entrar em ${offer.place.title}` : `Voltar a ${offer.place.title}`}</span>
                        </Button>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    )
}
