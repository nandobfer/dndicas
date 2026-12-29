import type { Control } from "../components/maps/MapViewport"
import type { View } from "../tokens/schema"
import type { Graph } from "../barriers/schema"
import { resolveSightSegments } from "../barriers/geometry"
import { spatialIndex } from "../barriers/collision"
import { cssColor, masterFloor, masterTile } from "./master-light"
import { touches, type LightSource, type Rect } from "./light-channels"
import { lightFields } from "./perception"
import { block, lightSurface, type Area } from "./light-surface"
import { COVER, LIT, NIGHT, playerLight } from "./player-light"
import type { Grid } from "../maps/schema"
import { daylight, type Vision } from "./schema"
import type { TableSession } from "../table/realtime/session"
import { drawMap } from "../maps/map-source"
import { memoryLayer } from "../exploration/renderer"
import { context, shade, VEIL } from "./light-mask"

/** Pontos de luz do mestre calculados por quadro. */
const budget = 2 * block * block

/** Luz do mestre: calculada por blocos do mapa e aplicada de uma vez com `multiply`, como na máscara do jogador (`shade`). */
function masterLight(control: Control, graph: Graph, grid: Grid, width: number, height: number, items: () => readonly View[]) {
    const ambient = graph.ambient ?? daylight,
        floor = masterFloor(ambient),
        neutral = floor.every((channel) => channel === 1),
        shadow = cssColor(floor)
    const tree = spatialIndex(resolveSightSegments(graph)),
        unit = grid.size / grid.distance
    const sources = new Map<string, { view: View; key: string; light?: LightSource }>()
    let lights = new Map<string, LightSource>()
    const near = (rect: Rect) => [...lights].filter(([, light]) => touches(light, rect))
    const surface = lightSurface({
        width,
        height,
        budget,
        layers: [{ fill: shadow }],
        key: (rect) =>
            near(rect)
                .map(([name]) => name)
                .join("|"),
        render: (rect, step) => {
            const { data, ...size } = masterTile(
                near(rect).map(([, light]) => light),
                ambient,
                rect,
                step,
            )
            return { ...size, layers: [data] }
        },
    })
    function read() {
        const active = new Map<string, LightSource>()
        const ids = new Set<string>()
        for (const t of items()) {
            if (!t.light?.enabled) continue
            ids.add(t.id)
            let source = sources.get(t.id)
            // O mesmo objeto é o mesmo token no mesmo lugar.
            const key = source?.view === t ? source.key : JSON.stringify([t.position, t.rotation, t.light, t.missing])
            if (source?.key === key) source.view = t
            else {
                source = { view: t, key, light: lightFields([{ ...t, public: true }], tree, unit)[0] }
                sources.set(t.id, source)
            }
            if (source.light) active.set(`${t.id}${key}`, source.light)
        }
        for (const id of sources.keys()) if (!ids.has(id)) sources.delete(id)
        return active
    }
    const off = control.register("vision", (ctx, frame) => {
        lights = read()
        ctx.globalCompositeOperation = "multiply"
        if (!lights.size) {
            surface.release()
            ctx.fillStyle = shadow
            if (!neutral) ctx.fillRect(0, 0, width, height)
            return
        }
        const area = surface.update(frame)
        if (!area) return
        ctx.drawImage(area.canvases[0]!, ...area.from, ...area.rect)
        if (area.pending) control.invalidate()
    })
    function destroy() {
        off()
        surface.release()
    }
    return { destroy, update: () => {} }
}
/** Luz, visão e cobertura do jogador, calculadas a cada quadro na posição em que os tokens aparecem. */
function mountPlayer(control: Control, grid: Grid, width: number, height: number, items: () => readonly View[], room: TableSession | null) {
    const light = playerLight({ grid, width, height, items, moved: () => room?.movedSources() })
    const memory = room ? memoryLayer(room, control.invalidate, { width, height }, control.still) : undefined
    /** Lembranças já pintadas na cobertura, por bloco. */
    const painted = new Map<string, HTMLCanvasElement>()
    let area: Area | undefined,
        vision: Vision | undefined
    const off = control.register("terrain", (ctx, frame) => {
        const source = control.source()
        area = undefined
        if (!source || !vision?.scene) return
        light.read()
        area = light.paint(frame)
        if (!area) return
        if (area.moved) painted.clear()
        for (const key of area.painted) painted.delete(key)
        drawMap(ctx, source, frame)
        shade(ctx, area.canvases[LIT]!, area.canvases[NIGHT], area.from, area.rect)
        if (area.pending) control.invalidate()
    })
    // A cobertura deve continuar ocultando entidades inclusive sobre lembranças.
    // Pinte a lembrança só nos pixels opacos da máscara, antes de sobrepor à mesa.
    const end = control.register("mask", (ctx, frame) => {
        const canvas = area?.canvases[COVER]
        if (!area || !canvas) {
            ctx.fillStyle = VEIL
            ctx.fillRect(0, 0, width, height)
            return
        }
        if (memory) {
            const cover = context(canvas),
                { scale, corner } = area
            cover.save()
            cover.setTransform(1 / scale, 0, 0, 1 / scale, -corner[0] / scale, -corner[1] / scale)
            cover.globalCompositeOperation = "source-atop"
            memory.draw(cover, frame, painted)
            cover.restore()
        }
        ctx.drawImage(canvas, ...area.from, ...area.rect)
    })
    return {
        update(next?: Vision) {
            vision = next
            light.update(next)
            memory?.update(next?.memory, room?.observing)
            control.invalidate()
        },
        /**
         * O token saiu da visão neste quadro. Quem só foi revelado pelo arraste (`provisional`) não consta da lista da sala.
         * O personagem do próprio jogador aparece mesmo no escuro, como na regra do servidor.
         */
        conceals: (t: View, provisional: boolean) => !!vision?.scene && (provisional || light.moving()) && !(t.kind === "character" && t.self) && !light.sees(t.position),
        destroy() {
            off()
            end()
            memory?.reset()
            light.release()
        },
    }
}
export function mountVision(
    control: Control,
    graph: Graph | undefined,
    grid: Grid,
    width: number,
    height: number,
    items: () => readonly View[],
    room: TableSession | null,
): { destroy: () => void; update: (vision?: Vision) => void; conceals?: (t: View, provisional: boolean) => boolean } {
    if (graph) return masterLight(control, graph, grid, width, height, items)
    return mountPlayer(control, grid, width, height, items, room)
}
