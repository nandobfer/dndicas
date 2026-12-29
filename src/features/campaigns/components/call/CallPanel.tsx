import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { closestCenter, DndContext, MouseSensor, TouchSensor, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core"
import { horizontalListSortingStrategy, SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { AudioLines, ChevronDown, ChevronUp, Columns3, GripHorizontal, Rows3 } from "lucide-react"
import type { WindowSize } from "@/components/ui/glass-window-bounds"
import { EDGE_CURSOR, RESIZE_HANDLES, useWindowGesture } from "@/components/ui/use-window-gesture"
import { cn } from "@/lib/utils"
import {
    arrangeOrder,
    BAR_HEIGHT,
    BAR_TOUCH_HEIGHT,
    BAR_TOUCH_WIDTH,
    BAR_WIDTH,
    isCompact,
    measurePanel,
    moveInOrder,
    movePanel,
    placeBar,
    placeCards,
    placePanel,
    placeRequests,
    REQUESTS_LEAST_HEIGHT,
    resizePanel,
} from "../../call/layout"
import type { Panel } from "../../call/preferences"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useCall, type Person } from "./CampaignCallProvider"
import { CallPanelItem } from "./CallPanelItem"

const DURATION = "180ms ease-out"
/** Ninguém limita o retângulo do redimensionamento antes do `resizePanel`: com a lista cheia, a borda para e os vídeos ainda crescem. */
const UNBOUND = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
const action = "grid size-6 shrink-0 place-items-center rounded-md hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-primary"
/** Some até o mouse ou o foco chegar. Sem mouse, fica à vista. O lugar é fixo: nada se desloca. */
const discreet =
    "opacity-0 transition-opacity motion-reduce:transition-none group-hover/panel:opacity-100 group-focus-within/panel:opacity-100 [@media(hover:none)]:opacity-100 [html[data-table-large]_&]:opacity-100"

/**
 * Painel único dos vídeos. Três gestos, cada um com o seu ponto de partida: a barra move, as bordas redimensionam e o cartão troca de lugar
 * na lista. O gesto fica aqui e só é guardado quando termina.
 */
export function CallPanel({ people, area, onTight }: { people: Person[]; area: WindowSize; onTight?: (tight: boolean) => void }) {
    const { prefs, set } = useCall(),
        { large } = useTableLayout()
    const [live, preview] = useState<Panel>(),
        [dropped, drop] = useState(false),
        [settled, settle] = useState<WindowSize>()
    const panel = live ?? prefs.panel,
        vertical = panel.orientation === "vertical"
    const byId = new Map(people.map((person) => [person.member.id, person])),
        ids = [...byId.keys()],
        order = arrangeOrder(ids, prefs.order),
        compact = isCompact(area),
        small = order.map((id) => prefs.small[id] ?? compact)
    const low = small.filter(Boolean).length,
        shape = { big: order.length - low, small: low, touch: large }
    const frame = measurePanel(shape, panel, area),
        rect = placePanel(panel, frame, area),
        list = placeCards(small, frame, panel.orientation)

    // Os pedidos de travessia abrem por cima e desviam da barra. No meio do gesto eles ficam onde estão.
    const root = useRef<HTMLDivElement>(null),
        moving = !!live,
        spot = placeRequests(rect, placeBar(rect, frame, large), area)
    useLayoutEffect(() => {
        const table = root.current!.closest<HTMLElement>("[data-campaign-table]")
        if (!table || moving) return
        for (const [side, value] of Object.entries({ top: spot.top, right: spot.right, bottom: spot.bottom, width: spot.width, least: REQUESTS_LEAST_HEIGHT }))
            table.style.setProperty(`--requests-${side}`, `${value}px`)
        onTight?.(spot.tight)
    }, [moving, spot.top, spot.right, spot.bottom, spot.width, spot.tight, onTight])
    useLayoutEffect(() => {
        const table = root.current!.closest<HTMLElement>("[data-campaign-table]")
        return () => {
            for (const side of ["top", "right", "bottom", "width", "least"]) table?.style.removeProperty(`--requests-${side}`)
            onTight?.(false)
        }
    }, [onTight])

    // Sem transição no gesto, ao soltar um cartão (ele já está no lugar) e quando é a tela que muda, inclusive na primeira exibição.
    const animated = !live && !dropped && settled === area
    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            settle(area)
            drop(false)
        })
        return () => cancelAnimationFrame(frame)
    }, [area, dropped])

    const from = useRef({ panel, shape, area, rect, tile: frame.tile }),
        result = useRef<Panel>(undefined)
    const gesture = useWindowGesture({
        enabled: true,
        min: { width: 0, height: 0 },
        begin: (edge) => {
            from.current = { panel, shape, area, rect, tile: frame.tile }
            return { rect, area: edge ? UNBOUND : { left: 0, top: 0, right: area.width, bottom: area.height } }
        },
        update: (to, edge) => {
            const start = from.current
            result.current = edge ? resizePanel(start.shape, start.panel, start, to, edge, start.area) : movePanel(start.panel, to, start.area)
            preview(result.current)
        },
        finish: () => {
            const next = result.current
            result.current = undefined
            preview(undefined)
            // Sobre o estado mais recente: um volume alterado durante o gesto continua valendo.
            if (next) set((latest) => ({ ...latest, panel: next }))
        },
    })
    const change = (patch: Partial<Panel>) => set((latest) => ({ ...latest, panel: { ...latest.panel, ...patch } }))

    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
        // Um deslize rola a lista: para pegar o cartão é preciso segurar.
        useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    )
    const reorder = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return
        drop(true)
        set((latest) => ({ ...latest, order: moveInOrder(ids, latest.order, String(active.id), order.indexOf(String(over.id))) }))
    }
    const name = (id: string | number) => byId.get(String(id))?.member.name ?? "Participante",
        at = (id: string | number) => `posição ${order.indexOf(String(id)) + 1} de ${order.length}`
    const announcements: Announcements = {
        onDragStart: ({ active }) => `${name(active.id)}, ${at(active.id)}.`,
        onDragOver: ({ active, over }) => (over ? `${name(active.id)} sobre a ${at(over.id)}.` : undefined),
        onDragEnd: ({ active, over }) => (over ? `${name(active.id)} na ${at(over.id)}.` : `${name(active.id)} ficou onde estava.`),
        onDragCancel: ({ active }) => `${name(active.id)} ficou onde estava.`,
    }
    // O cartão só anda no sentido da lista.
    const modifiers = useMemo(
        () => [({ transform }: { transform: { x: number; y: number; scaleX: number; scaleY: number } }) => ({ ...transform, [vertical ? "x" : "y"]: 0 })],
        [vertical],
    )

    const turn = vertical ? "Mostrar vídeos em linha" : "Mostrar vídeos em coluna",
        fold = panel.collapsed ? "Expandir painel" : "Recolher painel"
    return (
        <div
            ref={root}
            role="group"
            aria-label="Vídeos da chamada"
            data-call-panel
            className="group/panel pointer-events-auto absolute text-white motion-reduce:!transition-none"
            style={{
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
                transition: animated ? ["left", "top", "width", "height"].map((side) => `${side} ${DURATION}`).join(", ") : "none",
            }}
        >
            <div className={cn("flex size-full overflow-hidden rounded-xl border border-white/15 bg-slate-950/65 shadow-xl backdrop-blur-xl", !frame.beside && "flex-col")}>
                <div
                    data-call-bar
                    className="flex shrink-0 items-center px-1"
                    style={frame.beside ? { width: large ? BAR_TOUCH_WIDTH : BAR_WIDTH } : { height: large ? BAR_TOUCH_HEIGHT : BAR_HEIGHT }}
                >
                    <div
                        data-call-grip
                        title="Arrastar painel de vídeos"
                        className="flex h-full min-w-0 flex-1 cursor-grab touch-none select-none items-center gap-1.5 px-1 text-xs active:cursor-grabbing"
                        onPointerDown={(e) => gesture.start(e, null)}
                    >
                        <GripHorizontal aria-hidden className="size-4 shrink-0 text-white/70" />
                        {panel.collapsed && (
                            <>
                                <span className="truncate">{order.length === 1 ? "1 na chamada" : `${order.length} na chamada`}</span>
                                {people.some(({ peer }) => peer.speaking) && (
                                    <AudioLines className="size-4 shrink-0 text-emerald-300" aria-label="Alguém está falando" />
                                )}
                            </>
                        )}
                    </div>
                    {!panel.collapsed && (
                        <button
                            type="button"
                            className={cn(action, discreet)}
                            aria-label={turn}
                            title={turn}
                            onClick={() => change({ orientation: vertical ? "horizontal" : "vertical" })}
                        >
                            {vertical ? <Columns3 aria-hidden className="size-4" /> : <Rows3 aria-hidden className="size-4" />}
                        </button>
                    )}
                    <button
                        type="button"
                        className={cn(action, !panel.collapsed && discreet)}
                        aria-label={fold}
                        aria-expanded={!panel.collapsed}
                        title={fold}
                        onClick={() => change({ collapsed: !panel.collapsed })}
                    >
                        {panel.collapsed ? <ChevronDown aria-hidden className="size-4" /> : <ChevronUp aria-hidden className="size-4" />}
                    </button>
                </div>
                {!panel.collapsed && (
                    <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        modifiers={modifiers}
                        accessibility={{ announcements }}
                        onDragEnd={reorder}
                    >
                        <SortableContext items={order} strategy={vertical ? verticalListSortingStrategy : horizontalListSortingStrategy}>
                            <div
                                data-call-list
                                className={cn(
                                    "min-h-0 min-w-0 flex-1 overscroll-contain [scrollbar-width:thin]",
                                    vertical ? "touch-pan-y" : "touch-pan-x",
                                    !frame.overflow ? "overflow-hidden" : vertical ? "overflow-x-hidden overflow-y-auto" : "overflow-x-auto overflow-y-hidden",
                                )}
                                onWheel={(e) => {
                                    // A roda do mouse só tem o eixo vertical. O menu do participante sai em portal, mas o evento dele também passa aqui.
                                    if (vertical || e.deltaX || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return
                                    e.currentTarget.scrollLeft += e.deltaY * (e.deltaMode ? 16 : 1)
                                }}
                            >
                                <div className="relative" style={{ width: list.width, height: list.height }}>
                                    <AnimatePresence initial={false}>
                                        {order.map((id, i) => (
                                            <CallPanelItem
                                                key={id}
                                                person={byId.get(id)!}
                                                rect={list.cards[i]!}
                                                small={small[i]!}
                                                transition={animated ? DURATION : undefined}
                                            />
                                        ))}
                                    </AnimatePresence>
                                </div>
                            </div>
                        </SortableContext>
                    </DndContext>
                )}
            </div>
            {!panel.collapsed &&
                shape.big > 0 &&
                RESIZE_HANDLES.map(([edge, className]) => (
                    <div
                        key={edge}
                        data-window-resize={edge}
                        // Cantos de baixo menores que os das janelas, para não cobrir o menu do último cartão.
                        className={cn("absolute touch-none select-none", className, (edge === "se" || edge === "sw") && "size-3.5")}
                        style={{ cursor: EDGE_CURSOR[edge] }}
                        onPointerDown={(e) => gesture.start(e, edge)}
                    />
                ))}
        </div>
    )
}
