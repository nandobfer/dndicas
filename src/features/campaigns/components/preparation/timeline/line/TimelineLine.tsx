"use client"

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from "react"
import { useMediaQuery } from "@/core/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { campaignLine } from "../../../../plan/line"
import { lineExtent, lineRange, lineSizes, LINE_STEP } from "../../../../plan/line-camera"
import { describeMark, lineDetail, lineLabels, lineMarks, LINE_GAP, markOf, neighborMark, previewOf, type LineMark } from "../../../../plan/line-view"
import type { PlanDirection } from "../../../../plan/view"
import { CameraControls } from "../CameraControls"
import { useTimeline, useTimelineActions, useTimelineChapters } from "../timeline-context"
import { LinePoint } from "./LinePoint"
import { LinePreview } from "./LinePreview"
import { LineChapters, LineOptions, LineTracks } from "./LineTracks"
import { useLineCamera, type LineCamera } from "./useLineCamera"
import { useLinePreview } from "./useLinePreview"

const DIRECTIONS: Partial<Record<string, PlanDirection>> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }
/** Antes disto o gesto ainda é um clique. */
const DRAG_THRESHOLD = 5
const WHEEL = 0.0022
/** Distância da borda em que o desenho do ponto ainda aparece inteiro. */
const EDGE = 14
const PREVIEW = { width: 320, gap: 26, max: 440, edge: 8 }

export interface TimelineLineHandle {
    /** Devolve o foco a quem abriu o item: a linha dele na prévia ou o ponto que o representa. */
    focus: (id: string | null) => void
}

export interface TimelineLineProps {
    selected: string | null
    /** Largura coberta pelo painel. */
    right: number
    memory: Map<string, LineCamera>
    memoryKey: string
    className?: string
    children?: ReactNode
    ref?: Ref<TimelineLineHandle>
}

function useSize() {
    const [size, setSize] = useState<{ width: number; height: number } | null>(null)
    const [element, attach] = useState<HTMLDivElement | null>(null)
    useLayoutEffect(() => {
        if (!element) return
        const measure = () => {
            const { clientWidth: width, clientHeight: height } = element
            // Com a aba oculta não há tamanho: vale o último.
            if (width && height) setSize((before) => (before?.width === width && before.height === height ? before : { width, height }))
        }
        measure()
        if (typeof ResizeObserver === "undefined") return
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
    }, [element])
    return [size, attach] as const
}

/** A campanha como uma linha com ramificações (DND-149): outra leitura do mesmo plano, que se explora sem sair do lugar. */
export function TimelineLine({ selected, right, memory, memoryKey, className, children, ref }: TimelineLineProps) {
    const { content, tree, stages, issues } = useTimeline()
    const { menu, open } = useTimelineActions()
    const chapters = useTimelineChapters()
    const line = useMemo(() => campaignLine(content), [content])
    const growing = chapters?.growth ? (line.chapters.find((chapter) => chapter.id === chapters.growth!.chapterId)?.start ?? null) : null
    const gap = useMediaQuery("(pointer: coarse)") ? LINE_GAP.coarse : LINE_GAP.fine
    const [size, measure] = useSize()
    const root = useRef<HTMLDivElement>(null)
    /** Último ponto em que o mestre esteve. */
    const [cursor, setCursor] = useState<string | null>(null)
    const { camera, pan, zoom, fit, reveal, center, frameItems, stop } = useLineCamera({ line, size, right, selected, cursor, memory, memoryKey })
    const scale = camera?.view.scale ?? 1

    const extent = useMemo(() => lineExtent(line), [line])
    const sizes = camera && lineSizes(extent, camera.frame, scale)
    const lane = sizes?.lane

    const [depth, setDepth] = useState<number>()
    const detail = lineDetail(scale, gap, depth)
    if (camera && detail !== depth) setDepth(detail)
    const current = content.currentNodeId ? line.pointOf(content.currentNodeId) : null
    const chosen = selected ? line.pointOf(selected) : null
    const marks = useMemo(() => lineMarks(line, content, { scale, gap, detail, lane, current, selected: chosen }), [line, content, scale, gap, detail, lane, current, chosen])
    const labels = useMemo(() => lineLabels(marks, line, tree, { scale, lane, current, selected: chosen }), [marks, line, tree, scale, lane, current, chosen])
    const named = useMemo(() => new Map(labels.filter((label) => !label.option).map((label) => [label.id, label])), [labels])
    const options = useMemo(() => labels.filter((label) => label.option), [labels])
    const holder = useMemo(() => markOf(marks, line, tree), [marks, line, tree])
    /** Onde o mestre está na história, mesmo que tenha arrastado a linha para outro trecho. */
    const here = (cursor && holder(cursor)) || (chosen && holder(chosen)) || (current && holder(current)) || (marks[0]?.id ?? null)
    const placeOf = (item: LineMark) => (camera && sizes ? { x: camera.view.x + item.x * scale, y: camera.view.y + sizes.top + item.lane * sizes.lane } : null)
    const onScreen = (item: LineMark) => {
        const at = placeOf(item)
        return at !== null && camera !== null && at.x >= EDGE && at.x <= camera.frame.width - camera.frame.right - EDGE && at.y >= EDGE && at.y <= camera.frame.height - EDGE
    }
    /** O Tab entra pelo trecho que está na tela: onde o mestre está ou, se isso ficou fora dela, o ponto mais perto do meio. */
    const tab = (() => {
        const own = marks.find((item) => item.id === here)
        if (!camera || !own || onScreen(own)) return here
        const [x, y] = [(camera.frame.width - camera.frame.right) / 2, camera.frame.height / 2]
        const distance = (item: LineMark) => Math.hypot(placeOf(item)!.x - x, placeOf(item)!.y - y)
        const visible = marks.filter(onScreen)
        return (visible.length ? visible : marks).reduce((best, item) => (distance(item) < distance(best) ? item : best)).id
    })()

    /** Pedido de foco: espera o ponto existir na tela. Quieto, ele não abre a prévia. */
    const [wanted, setWanted] = useState<{ id: string; quiet: boolean } | null>(null)
    const quiet = useRef(false)
    const pressing = useRef(false)
    const goTo = useCallback((id: string, silent: boolean) => {
        setCursor(id)
        setWanted({ id, quiet: silent })
    }, [])
    const onEscape = useCallback((id: string) => goTo(id, true), [goTo])
    const { preview, enter, leave, hold, show, pin, close, drift } = useLinePreview({ root, onEscape })
    const markElement = (id: string | null) => (id ? (root.current?.querySelector<HTMLElement>(`[data-line-mark="${id}"]`) ?? null) : null)
    useLayoutEffect(() => {
        if (!wanted) return
        const target = root.current?.querySelector<HTMLElement>(`[data-line-mark="${holder(wanted.id)}"]`)
        quiet.current = wanted.quiet
        target?.focus({ preventScroll: true })
        quiet.current = false
        // eslint-disable-next-line react-hooks/exhaustive-deps -- o foco vai uma vez por pedido, não a cada mudança dos pontos.
    }, [wanted])

    // O item da prévia pode ter saído do plano.
    const mark = preview && tree.byId.has(preview.mark.id) ? preview.mark : null
    const reading = useMemo(() => (mark ? { ...mark, items: mark.items.filter((id) => tree.byId.has(id)) } : null), [mark, tree])
    const anchor = mark ? holder(mark.id) : null
    const [trace, setTrace] = useState<{ of: string; links: readonly string[] } | null>(null)
    const emphasis = useMemo(() => (reading ? new Set(trace?.of === reading.id ? trace.links : previewOf(reading, line, tree).links) : null), [reading, trace, line, tree])
    const box = useRef<HTMLDivElement>(null)
    const [entering, setEntering] = useState<string | null>(null)
    useLayoutEffect(() => {
        if (entering) box.current?.querySelector<HTMLElement>("[data-line-open]")?.focus({ preventScroll: true })
    }, [entering])

    useImperativeHandle(
        ref,
        () => ({
            focus: (id) => {
                const row = id && box.current?.querySelector<HTMLElement>(`[data-line-open="${id}"]`)
                if (row) return row.focus({ preventScroll: true })
                const back = mark?.id ?? cursor ?? id
                if (back) goTo(back, true)
            },
        }),
        [mark, cursor, goTo],
    )

    const onEnter = useCallback((next: LineMark, event: PointerEvent) => event.pointerType === "mouse" && !pressing.current && enter(next), [enter])
    const onLeave = useCallback((event: PointerEvent) => event.pointerType === "mouse" && leave(), [leave])
    const seen = useRef(onScreen)
    useLayoutEffect(() => {
        seen.current = onScreen
    })
    const onFocus = useCallback(
        (next: LineMark) => {
            setCursor(next.id)
            if (quiet.current || pressing.current) return
            show(next)
            // Entre dois pontos distantes pode não haver nenhum na tela: o foco nunca fica onde não se vê.
            if (!seen.current(next)) reveal(next.id)
        },
        [show, reveal],
    )
    const pinned = preview?.pinned ?? false
    const onPin = useCallback(
        (next: LineMark, event: MouseEvent) => {
            setCursor(next.id)
            if (chapters?.picking) return chapters.pick(next.id)
            if (pinned && mark?.id === next.id) return close()
            pin(next)
            // Clique sem ponteiro é do leitor de tela ou do teclado: o foco entra na prévia.
            if (event.detail === 0) setEntering(`${next.id}:${Date.now()}`)
        },
        [pin, close, pinned, mark, chapters],
    )

    const zoomBy = (factor: number, animated: boolean) => {
        const point = marks.find((item) => item.id === here)
        zoom(factor, point && onScreen(point) ? placeOf(point) : null, animated)
    }
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const at = event.target instanceof HTMLElement ? event.target.dataset.lineMark : undefined
        if (!at || event.ctrlKey || event.metaKey || event.altKey) return
        const direction = DIRECTIONS[event.key]
        const focused = marks.find((item) => item.id === at)
        if (direction) {
            const next = neighborMark(marks, line, at, direction, scale)
            if (next) {
                reveal(next)
                goTo(next, false)
            }
        } else if ((event.key === "Enter" || event.key === " ") && chapters?.picking) chapters.pick(at)
        else if ((event.key === "Enter" || event.key === " ") && focused) {
            pin(focused)
            setEntering(`${at}:${event.timeStamp}`)
        } else if (event.key === "Escape" && selected) {
            open(null)
        } else if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey) || event.key.toLowerCase() === "m") && menu) {
            const place = markElement(at)?.getBoundingClientRect()
            menu(at, { x: place?.left ?? 0, y: place?.bottom ?? 0 })
        } else if (event.key === "+" || event.key === "=" || event.key === "-") {
            zoomBy(event.key === "-" ? 1 / LINE_STEP : LINE_STEP, false)
            // Afastar pode juntar o ponto a um grupo: o foco acompanha.
            goTo(at, true)
        } else if (event.key === "0") {
            fit(false)
            goTo(at, true)
        } else return
        event.preventDefault()
        event.stopPropagation()
    }

    const pointers = useRef(new Map<number, { x: number; y: number }>())
    const gesture = useRef<{ x: number; y: number; moved: boolean } | null>(null)
    const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "mouse" && event.button !== 0) return
        if (event.isPrimary) pointers.current.clear()
        stop()
        pressing.current = true
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        if (pointers.current.size === 1) gesture.current = { x: event.clientX, y: event.clientY, moved: false }
        else if (gesture.current) gesture.current.moved = true
    }
    const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const before = pointers.current.get(event.pointerId)
        const state = gesture.current
        if (!before || !state) return
        const now = { x: event.clientX, y: event.clientY }
        if (pointers.current.size === 1 && !state.moved) {
            if (Math.hypot(now.x - state.x, now.y - state.y) < DRAG_THRESHOLD) return
            state.moved = true
            before.x = state.x
            before.y = state.y
        }
        // Só depois de virar arraste: capturar antes roubaria o clique do ponto.
        if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.setPointerCapture?.(event.pointerId)
        drift()
        const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
        pointers.current.set(event.pointerId, now)
        if (!other) return pan(now.x - before.x, now.y - before.y)
        const spread = (point: { x: number; y: number }) => Math.max(24, Math.hypot(point.x - other.x, point.y - other.y))
        const { left, top } = event.currentTarget.getBoundingClientRect()
        zoom(spread(now) / spread(before), { x: (now.x + other.x) / 2 - left, y: (now.y + other.y) / 2 - top })
        pan((now.x - before.x) / 2, (now.y - before.y) / 2)
    }
    const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
        pointers.current.delete(event.pointerId)
        if (!pointers.current.size) pressing.current = false
    }
    /** O fim de um arraste não é um clique no ponto que ficou embaixo. */
    const onClickCapture = (event: MouseEvent) => {
        if (!gesture.current?.moved || event.detail === 0) return
        gesture.current = null
        event.preventDefault()
        event.stopPropagation()
        event.nativeEvent.stopImmediatePropagation()
    }
    const surface = useCallback(
        (element: HTMLDivElement | null) => {
            root.current = element
            measure(element)
        },
        [measure],
    )
    useEffect(() => {
        const element = root.current
        if (!element) return
        // Ouvinte próprio porque o do React não consegue impedir a página de rolar.
        const wheel = (event: WheelEvent) => {
            if (event.target instanceof Element && event.target.closest("[data-testid=line-preview]")) return
            event.preventDefault()
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
            drift()
            if (event.shiftKey || (!event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY))) pan(-(event.deltaX || event.deltaY) * unit, 0)
            else {
                const { left, top } = element.getBoundingClientRect()
                zoom(Math.exp(-event.deltaY * unit * (event.ctrlKey ? WHEEL * 4 : WHEEL)), { x: event.clientX - left, y: event.clientY - top })
            }
        }
        element.addEventListener("wheel", wheel, { passive: false })
        return () => element.removeEventListener("wheel", wheel)
    }, [pan, zoom, drift])

    const range = camera && lineRange(extent, camera.frame)
    const from = camera ? Math.floor((-camera.view.x - 120) / scale) : 0
    const to = camera ? Math.ceil((camera.frame.width - camera.view.x + 120) / scale) : 0
    const visible = useMemo(() => ({ from, to }), [from, to])
    const place = (() => {
        const at = anchor ? marks.find((item) => item.id === anchor) : undefined
        const spot = at && placeOf(at)
        if (!spot || !camera) return null
        const { frame } = camera
        const room = frame.width - frame.right
        const { x, y } = spot
        if (x < -20 || x > room + 20 || y < -20 || y > frame.height + 20) return null
        const width = Math.min(PREVIEW.width, room - PREVIEW.edge * 2)
        const [above, below] = [y - PREVIEW.gap - PREVIEW.edge, frame.height - y - PREVIEW.gap - PREVIEW.edge]
        const side = below >= Math.min(260, above) ? { top: y + PREVIEW.gap, maxHeight: Math.min(PREVIEW.max, below) } : { bottom: frame.height - y + PREVIEW.gap, maxHeight: Math.min(PREVIEW.max, above) }
        return { left: Math.min(Math.max(PREVIEW.edge, x - width / 2), room - width - PREVIEW.edge), width, ...side }
    })()

    return (
        <div className={cn("relative overflow-hidden rounded-2xl border border-white/10 bg-black/30", className)} data-testid="timeline-line" data-detail={detail} data-scale={camera?.view.scale} data-x={camera?.view.x} data-y={camera?.view.y} data-lane={lane}>
            <div
                ref={surface}
                role="application"
                aria-label="Linha da campanha. Use as setas para andar pela rota e entre rotas, Enter para ver o que há no ponto, M para as ações e Esc para fechar."
                className="absolute inset-0 cursor-grab select-none overflow-hidden active:cursor-grabbing"
                // Quando todas as faixas cabem, o dedo na vertical continua rolando a página.
                style={{ touchAction: camera && sizes && sizes.height <= camera.frame.height ? "pan-y" : "none" }}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={onPointerEnd}
                onClickCapture={onClickCapture}
            >
                {camera && sizes && (
                    <>
                        <div className="absolute left-0 top-0 w-full" style={{ transform: `translateY(${camera.view.y}px)` }}>
                            <LineChapters line={line} scale={scale} x={camera.view.x} width={camera.frame.width} sizes={sizes} selected={selected} />
                        </div>
                        <div className="absolute left-0 top-0" style={{ transform: `translate(${camera.view.x}px, ${camera.view.y + sizes.top}px)` }}>
                            <LineTracks line={line} scale={scale} lane={sizes.lane} range={visible} emphasis={emphasis} />
                            <LineOptions line={line} labels={options} />
                            {marks.map((item) =>
                                item.id !== tab && item.id !== here && item.id !== anchor && (item.x < from || item.x > to) ? null : (
                                    <LinePoint
                                        key={item.id}
                                        mark={item}
                                        label={named.get(item.id)}
                                        x={item.x * scale}
                                        y={item.lane * sizes.lane}
                                        description={describeMark(item, line, tree, stages, { current: content.currentNodeId, issues: (id) => issues.get(id)?.length ?? 0 })}
                                        tab={item.id === tab}
                                        expanded={item.id === anchor && place !== null}
                                        selected={item.id === selected}
                                        current={item.id === current}
                                        rank={line.points.get(item.id)!.rank}
                                        origin={growing === null ? null : growing * scale}
                                        onEnter={onEnter}
                                        onLeave={onLeave}
                                        onFocus={onFocus}
                                        onBlur={leave}
                                        onPin={onPin}
                                    />
                                ),
                            )}
                        </div>
                        {reading && place && (
                            <LinePreview
                                ref={box}
                                mark={reading}
                                line={line}
                                style={place}
                                pinned={pinned}
                                onPin={() => pin(reading)}
                                onClose={() => {
                                    close()
                                    goTo(reading.id, true)
                                }}
                                onHold={hold}
                                onLeave={leave}
                                onZoom={(ids) => {
                                    close()
                                    frameItems(ids)
                                    goTo(reading.id, true)
                                }}
                                onTrace={(links) => setTrace(links && { of: reading.id, links })}
                            />
                        )}
                    </>
                )}
            </div>
            <CameraControls
                atMin={!camera || scale <= range!.min * 1.001}
                atMax={!camera || scale >= range!.max}
                onFit={() => fit()}
                onNow={
                    current
                        ? () => {
                              center(current)
                              goTo(current, true)
                          }
                        : null
                }
                onZoomOut={() => zoomBy(1 / LINE_STEP, true)}
                onZoomIn={() => zoomBy(LINE_STEP, true)}
            />
            {children}
        </div>
    )
}
