import type { Control } from "../components/maps/MapViewport"
import type { View } from "../tokens/schema"
import type { Graph } from "../barriers/schema"
import { resolveBlockingSegments } from "../barriers/geometry"
import { spatialIndex } from "../barriers/collision"
import { cssColor, masterFloor, masterTile } from "./master-light"
import { touches, type LightSource, type Rect } from "./light-channels"
import { lightFields } from "./perception"
import { block, lightSurface } from "./light-surface"
import type { Grid } from "../maps/schema"
import { daylight } from "./schema"
import type { TableSession } from "../table/realtime/session"
import { memoryLayer } from "../exploration/renderer"
import type { Manifest } from "../exploration/schema"
import { context, cut, shade, VEIL, type LightMask, type MapSource } from "./light-mask"

/** Pontos de luz do mestre calculados por quadro. */
const budget = 2 * block * block

/** Luz do mestre: calculada por blocos do mapa e aplicada de uma vez com `multiply`, como na máscara do jogador (`shade`). */
function masterLight(control: Control, graph: Graph, grid: Grid, width: number, height: number, items: () => View[]) {
    const ambient = graph.ambient ?? daylight,
        floor = masterFloor(ambient),
        neutral = floor.every((channel) => channel === 1),
        shadow = cssColor(floor)
    const tree = spatialIndex(resolveBlockingSegments(graph)),
        unit = grid.size / grid.distance
    const sources = new Map<string, { key: string; light?: LightSource }>()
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
            const key = JSON.stringify([t.position, t.rotation, t.light, t.missing])
            let source = sources.get(t.id)
            if (source?.key !== key) {
                source = { key, light: lightFields([{ ...t, public: true }], tree, unit)[0] }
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
export function mountVision(
    control: Control,
    graph: Graph | undefined,
    grid: Grid,
    width: number,
    height: number,
    items: () => View[],
    room: TableSession | null,
) {
    if (graph) return masterLight(control, graph, grid, width, height, items)
    const size = { width, height }
    const surface = () => {
        const canvas = document.createElement("canvas")
        canvas.width = width
        canvas.height = height
        return canvas
    }
    const mask = surface(),
        scratch = document.createElement("canvas"),
        cover = context(mask)
    cover.fillStyle = VEIL
    cover.fillRect(0, 0, width, height)
    /**
     * Mapa parado: cada bloco é iluminado uma vez e guardado em `map`. Vídeo: `light` e `night` guardam só a luz, aplicada
     * sobre o quadro atual a cada pintura.
     */
    let baked: { source: MapSource; map: HTMLCanvasElement } | undefined,
        live: { light: HTMLCanvasElement; night?: HTMLCanvasElement } | undefined
    /** Pedaços da prévia já iluminados. Com mapa parado, valem até a próxima prévia; os Canvas são reaproveitados. */
    let lit: { frame: object; source: MapSource } | undefined
    const previews: HTMLCanvasElement[] = []
    const drawn = new Map<string, LightMask>()
    const memory = room ? memoryLayer(room, control.invalidate, size, control.still) : undefined
    const painted = new Map<string, HTMLCanvasElement>()
    const rectOf = (key: string): Rect => {
        const [x, y] = key.split(":").map(Number)
        return [x, y, Math.min(block, width - x), Math.min(block, height - y)]
    }
    function put(key: string, part: LightMask | undefined) {
        const [x, y, w, h] = rectOf(key)
        if (baked) {
            const terrain = context(baked.map)
            terrain.clearRect(x, y, w, h)
            if (part) terrain.drawImage(cut(scratch, baked.source, size, [x, y, w, h], part), x, y)
        }
        if (live) {
            const light = context(live.light)
            light.fillStyle = "#000"
            light.fillRect(x, y, w, h)
            if (part) light.drawImage(part.light, x, y)
            if (live.night) context(live.night).clearRect(x, y, w, h)
            if (part?.night) context((live.night ??= surface())).drawImage(part.night, x, y)
        }
    }
    function discard() {
        for (const canvas of [baked?.map, live?.light, live?.night]) if (canvas) canvas.width = canvas.height = 1
        baked = live = undefined
    }
    /** Prepara as camadas do tipo de mapa atual. Trocar entre vídeo e imagem estática refaz os blocos já recebidos. */
    function ensure(source: MapSource) {
        if ("videoWidth" in source) {
            if (live) return
            discard()
            live = { light: surface() }
            const light = context(live.light)
            light.fillStyle = "#000"
            light.fillRect(0, 0, width, height)
        } else {
            if (baked?.source === source) return
            discard()
            baked = { source, map: surface() }
        }
        for (const [key, part] of drawn) put(key, part)
    }
    let scope: string | undefined
    function update(tiles: Record<string, string> = {}, manifest?: Manifest) {
        const source = control.source()
        if (source) ensure(source)
        if (scope !== manifest?.scope) {
            scope = manifest?.scope
            cover.globalCompositeOperation = "source-over"
            cover.fillRect(0, 0, width, height)
            for (const key of drawn.keys()) put(key, undefined)
            drawn.clear()
            painted.clear()
        }
        memory?.update(manifest, room?.observing)
        for (const key of new Set([...drawn.keys(), ...Object.keys(tiles)])) {
            const part = room?.terrain.mask(key, tiles[key])
            if (part === drawn.get(key)) continue
            painted.delete(key)
            const [x, y, w, h] = rectOf(key)
            cover.globalCompositeOperation = "source-over"
            cover.fillRect(x, y, w, h)
            put(key, part)
            if (!part) drawn.delete(key)
            else {
                cover.globalCompositeOperation = "destination-out"
                cover.drawImage(part.light, x, y)
                drawn.set(key, part)
            }
        }
        control.invalidate()
    }
    const off = control.register("terrain", (ctx) => {
        const source = control.source()
        if (!source) return
        ensure(source)
        if (baked) ctx.drawImage(baked.map, 0, 0)
        else if (live) {
            ctx.drawImage(source, 0, 0, width, height)
            shade(ctx, live.light, live.night, width, height)
        }
        const frame = room?.terrainPreview
        if (!frame) return
        const ready = !!baked && lit?.frame === frame && lit.source === source
        ctx.fillStyle = VEIL
        for (const [i, { x, y, w, h, mask }] of frame.parts.entries()) {
            ctx.fillRect(x, y, w, h)
            if (!mask) continue
            const canvas = (previews[i] ??= document.createElement("canvas"))
            ctx.drawImage(ready ? canvas : cut(canvas, source, size, [x, y, w, h], mask), x, y)
        }
        lit = { frame, source }
    })
    // A cobertura deve continuar ocultando entidades inclusive sobre lembranças.
    // Pinte a lembrança só nos pixels opacos da máscara, antes de sobrepor à mesa.
    const end = control.register("mask", (ctx, frame) => {
        cover.globalCompositeOperation = "source-atop"
        memory?.draw(cover, frame, painted)
        ctx.drawImage(mask, 0, 0)
    })
    function destroy() {
        off()
        end()
        memory?.reset()
        discard()
        for (const canvas of [mask, scratch, ...previews]) canvas.width = 1
    }
    return { destroy, update }
}
