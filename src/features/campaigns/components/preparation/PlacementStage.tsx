"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Maximize } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { areaBetween, drawAreas } from "../../encounters/areas"
import type { AreaKind } from "../../encounters/constants"
import type { Area } from "../../encounters/schema"
import { gridToWorld, worldToGrid, type Camera, type Point } from "../../maps/geometry"
import type { Grid } from "../../maps/schema"
import { snapTokenPosition } from "../../tokens/geometry"
import { MapViewport, type Control } from "../maps/MapViewport"

/** Referência fixa: o mapa remonta quando estas funções mudam. */
const still = () => undefined
const inside = (p: Point, map: { width: number; height: number }) => p.x >= 0 && p.y >= 0 && p.x <= map.width && p.y <= map.height
const NO_AREAS: readonly Area[] = []
const NO_PROBLEMS: ReadonlySet<string> = new Set()
const STEPS: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } }

export interface StageMarker {
    key: string
    name: string
    /** Lado, em casas. */
    size: number
    color: string
    hidden: boolean
    position: Point | null
    /** Dá para escolher, mas não para mover por aqui. */
    fixed?: boolean
    /** Só mostra que a casa está ocupada. */
    ground?: boolean
}
export type Placing = { key: string; position: Point | null }
export type StageBox = Pick<Area, "at" | "width" | "height">
export interface StageState<M extends StageMarker> {
    /** Os marcadores com o que foi solto no mapa e o servidor ainda não devolveu. */
    rows: readonly M[]
    place: (items: Placing[]) => Promise<void>
    /** Anda casas inteiras, na direção da grade. */
    nudge: (key: string, step: Point) => void
}

interface Props<M extends StageMarker> {
    label: string
    scene: { width: number; height: number; image: string; thumbnail?: string; grid: Grid }
    markers: readonly M[]
    problems?: ReadonlySet<string>
    editable: boolean
    picked: string | null
    onPick: (key: string | null) => void
    /** Grava as posições. Com erro, o marcador volta para onde estava. */
    onPlace: (items: Placing[]) => Promise<unknown>
    areas?: readonly Area[]
    /** Tipo de área que o arraste desenha; sem ele, o arraste move. */
    drawing?: AreaKind | null
    onArea?: (box: StageBox) => void
    toolbar?: ReactNode
    children?: (stage: StageState<M>) => ReactNode
}

/** O mapa em que o mestre põe os participantes, no encontro (DND-137) e nas cenas do elenco (DND-157). Monte com `key` da cena e da imagem. */
export function PlacementStage<M extends StageMarker>({ label, scene, markers, problems = NO_PROBLEMS, editable, picked, onPick, onPlace, areas = NO_AREAS, drawing = null, onArea, toolbar, children }: Props<M>) {
    const control = useRef<Control | null>(null),
        camera = useRef<Camera | null>(null),
        zoom = useRef<HTMLButtonElement>(null),
        coords = useRef<HTMLSpanElement>(null)
    const [mounted, mount] = useState<Control | null>(null)
    /** Posições soltas no mapa que o servidor ainda não devolveu. */
    const [moved, move] = useState<Readonly<Record<string, Point | null>>>({})
    /** O gesto em curso, desenhado sem passar pelo React. */
    const gesture = useRef<{ key: string; position: Point } | { from: Point; to: Point } | null>(null)
    const { grid, width, height, image, thumbnail } = scene
    const preview = useMemo(() => ({ width, height, image, thumbnail, grid }), [width, height, image, thumbnail, grid])
    const rows = useMemo(() => markers.map((row) => (row.key in moved ? { ...row, position: moved[row.key]! } : row)), [markers, moved])

    const place = async (items: Placing[]) => {
        move((now) => ({ ...now, ...Object.fromEntries(items.map(({ key, position }) => [key, position])) }))
        await onPlace(items)
        // Com sucesso o servidor já trouxe a posição; com erro, volta a de antes.
        move((now) => Object.fromEntries(Object.entries(now).filter(([key, value]) => items.every((item) => item.key !== key || item.position !== value))))
    }
    const latest = useRef({ place, rows, picked, onPick, onArea })
    useLayoutEffect(() => void (latest.current = { place, rows, picked, onPick, onArea }))

    const nudge = (key: string, step: Point) => {
        const row = rows.find((item) => item.key === key)
        if (!editable || !row?.position || row.fixed || row.ground) return
        const at = worldToGrid(grid, row.position)
        const position = gridToWorld(grid, { x: at.x + step.x, y: at.y + step.y })
        if (inside(position, scene)) void place([{ key, position }])
    }

    useLayoutEffect(() => {
        if (!mounted) return
        const offAreas = mounted.register("objects", (ctx, frame) => {
            const now = gesture.current
            drawAreas(ctx, frame.camera.zoom, areas)
            if (now && "from" in now && drawing) drawAreas(ctx, frame.camera.zoom, [{ kind: drawing, name: "", ...areaBetween(now.from, now.to, { width, height }) }])
        })
        const offMarkers = mounted.register("tokens", (ctx, frame) => {
            const z = frame.camera.zoom
            const now = gesture.current
            ctx.save()
            ctx.textAlign = "center"
            ctx.font = `600 ${13 / z}px sans-serif`
            for (const row of rows) {
                const at = now && "key" in now && now.key === row.key ? now.position : row.position
                if (!at) continue
                const radius = (row.size * grid.size) / 2
                ctx.globalAlpha = row.ground ? 0.5 : row.hidden ? 0.6 : 1
                ctx.beginPath()
                ctx.arc(at.x, at.y, radius, 0, Math.PI * 2)
                ctx.fillStyle = row.color
                ctx.fill()
                ctx.lineWidth = (row.key === picked ? 5 : 2.5) / z
                ctx.strokeStyle = problems.has(row.key) ? "#ef4444" : row.key === picked ? "#fde68a" : "#fff"
                ctx.setLineDash(row.hidden ? [6 / z, 4 / z] : [])
                ctx.stroke()
                ctx.setLineDash([])
                ctx.globalAlpha = 1
                ctx.fillStyle = "#fff"
                ctx.fillText(row.name, at.x, at.y + radius + 15 / z)
            }
            ctx.restore()
        })
        mounted.invalidate()
        return () => {
            offAreas()
            offMarkers()
        }
    }, [mounted, areas, rows, picked, problems, drawing, grid, width, height])

    useEffect(() => {
        if (!mounted || !editable) return
        const clear = () => {
            gesture.current = null
            mounted.invalidate()
        }
        const drop = (p: Point, size: number, free: boolean) => snapTokenPosition(grid, p, { width: size, height: size }, free)
        let offset: Point = { x: 0, y: 0 }
        return mounted.addTool({
            start(p) {
                if (drawing) {
                    if (!inside(p, { width, height })) return false
                    gesture.current = { from: p, to: p }
                    return true
                }
                const { rows: now, picked: key, place: send, onPick: pick } = latest.current
                const hit = [...now].reverse().find(({ position, size, ground }) => !ground && position && Math.hypot(position.x - p.x, position.y - p.y) <= (size * grid.size) / 2)
                if (hit) {
                    pick(hit.key)
                    if (hit.fixed) return true
                    offset = { x: hit.position!.x - p.x, y: hit.position!.y - p.y }
                    gesture.current = { key: hit.key, position: hit.position! }
                    return true
                }
                const waiting = now.find((row) => row.key === key && !row.position)
                if (!waiting || waiting.fixed || !inside(p, { width, height })) return false
                void send([{ key: waiting.key, position: drop(p, waiting.size, false) }])
                pick(now.find((row) => !row.position && !row.fixed && row.key !== waiting.key)?.key ?? null)
                return true
            },
            move(p) {
                const now = gesture.current
                if (!now) return
                gesture.current = "key" in now ? { ...now, position: { x: p.x + offset.x, y: p.y + offset.y } } : { ...now, to: p }
                mounted.invalidate()
            },
            finish(p, event) {
                const now = gesture.current
                clear()
                if (!now) return
                if ("key" in now) {
                    const row = latest.current.rows.find(({ key }) => key === now.key)
                    // Só um toque: escolhe sem mover.
                    if (!row?.position || (row.position.x === now.position.x && row.position.y === now.position.y)) return
                    const position = drop(now.position, row.size, event.shiftKey)
                    if (position.x !== row.position.x || position.y !== row.position.y) void latest.current.place([{ key: row.key, position }])
                    return
                }
                const box = areaBetween(now.from, p, { width, height })
                if (!drawing || box.width < grid.size / 4 || box.height < grid.size / 4) return
                latest.current.onArea?.(box)
            },
            cancel: clear,
        })
    }, [mounted, editable, drawing, grid, width, height])

    const walk = (event: KeyboardEvent) => {
        const step = STEPS[event.key]
        if (!step || !picked || drawing || event.defaultPrevented) return
        event.preventDefault()
        nudge(picked, step)
    }
    return (
        <section aria-label={label} className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                {toolbar}
                <Button size="sm" variant="ghost" onClick={() => control.current?.fit()}>
                    <Maximize aria-hidden /> Ajustar
                </Button>
                <Button ref={zoom} size="sm" variant="ghost" aria-label="Zoom de 100%" onClick={() => control.current?.zoom(0)} />
                <span ref={coords} className="ml-auto text-xs tabular-nums text-white/50" />
            </div>
            <div onKeyDown={walk} className="relative flex h-[60dvh] min-h-72 flex-col overflow-hidden rounded-xl border border-white/10 bg-black">
                <MapViewport map={preview} tool="select" grid={grid} change={still} control={control} camera={camera} zoom={zoom} coords={coords} onControl={mount} ready={still} />
            </div>
            {children?.({ rows, place, nudge })}
        </section>
    )
}
