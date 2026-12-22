import type { Control } from "../components/maps/MapViewport"
import type { View } from "../tokens/schema"
import type { Graph } from "../barriers/schema"
import { resolveBlockingSegments } from "../barriers/geometry"
import { spatialIndex } from "../barriers/collision"
import { field } from "./geometry"
import { cssColor, lightStops, masterFloor } from "./master-light"
import { rgb } from "./perception"
import type { Grid } from "../maps/schema"
import { daylight } from "./schema"
import type { TableSession } from "../table/realtime/session"
import { memoryLayer } from "../exploration/renderer"
import type { Manifest } from "../exploration/schema"

export const blankMap = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
export function mountVision(
    control: Control,
    graph: Graph | undefined,
    grid: Grid,
    width: number,
    height: number,
    items: () => View[],
    room: TableSession | null,
) {
    if (graph) {
        const ambient = graph.ambient ?? daylight,
            floor = masterFloor(ambient),
            neutral = floor.every((channel) => channel === 1)
        const tree = spatialIndex(resolveBlockingSegments(graph)),
            unit = grid.size / grid.distance
        const paths = new Map<string, { key: string; path: Path2D }>()
        let map: HTMLCanvasElement | undefined
        // Monte a luz à parte e multiplique o mapa uma vez, como no recorte do jogador (`cropRaw`): somar cor lavaria a imagem.
        const off = control.register("vision", (ctx) => {
            const lights = items().filter((t) => t.light?.enabled && t.light.intensity && !t.missing),
                active = new Set(lights.map((t) => t.id))
            for (const id of paths.keys()) if (!active.has(id)) paths.delete(id)
            if (neutral && !lights.length) return
            map ??= document.createElement("canvas")
            if (map.width !== ctx.canvas.width || map.height !== ctx.canvas.height) {
                map.width = ctx.canvas.width
                map.height = ctx.canvas.height
            }
            const shade = map.getContext("2d")!
            shade.setTransform(1, 0, 0, 1, 0, 0)
            shade.clearRect(0, 0, map.width, map.height)
            shade.save()
            shade.setTransform(ctx.getTransform())
            shade.beginPath()
            shade.rect(0, 0, width, height)
            shade.clip()
            shade.fillStyle = cssColor(floor)
            shade.fillRect(0, 0, width, height)
            for (const t of lights) {
                const l = t.light!,
                    { x, y } = t.position,
                    radius = (l.bright + l.dim) * unit,
                    direction = t.rotation + l.direction,
                    key = [x, y, radius, direction, l.angle].join(":")
                let cached = paths.get(t.id)
                if (cached?.key !== key) {
                    const path = new Path2D()
                    for (const p of field(t.position, radius, direction, l.angle, tree).polygon()) path.lineTo(p.x, p.y)
                    path.closePath()
                    cached = { key, path }
                    paths.set(t.id, cached)
                }
                const gradient = shade.createRadialGradient(x, y, 0, x, y, radius)
                for (const [at, opacity] of lightStops(l, ambient)) gradient.addColorStop(at, cssColor(rgb(l.color), opacity))
                shade.fillStyle = gradient
                shade.fill(cached.path)
            }
            shade.restore()
            ctx.setTransform(1, 0, 0, 1, 0, 0)
            ctx.globalCompositeOperation = "multiply"
            ctx.drawImage(map, 0, 0)
        })
        function destroy() {
            off()
            if (map) map.width = map.height = 1
        }
        return { destroy, update: () => {} }
    }
    const map = document.createElement("canvas"),
        mask = document.createElement("canvas")
    for (const canvas of [map, mask]) {
        canvas.width = width
        canvas.height = height
    }
    const terrain = map.getContext("2d")!,
        cover = mask.getContext("2d")!
    cover.fillStyle = "#060811"
    cover.fillRect(0, 0, width, height)
    const drawn = new Map<string, HTMLImageElement>()
    // Todos os recortes já foram decodificados. Atualize cor e alfa antes da próxima pintura.
    const memory = room ? memoryLayer(room, control.invalidate) : undefined
    const painted = new Map<string, HTMLImageElement>()
    let scope: string | undefined
    function update(tiles: Record<string, string> = {}, manifest?: Manifest) {
        if (scope !== manifest?.scope) {
            scope = manifest?.scope
            cover.globalCompositeOperation = "source-over"
            cover.fillRect(0, 0, width, height)
            terrain.clearRect(0, 0, width, height)
            drawn.clear()
            painted.clear()
        }
        memory?.update(manifest, room?.observing)
        for (const key of new Set([...drawn.keys(), ...Object.keys(tiles)])) {
            const img = room?.terrain.image(key, tiles[key])
            if (img === drawn.get(key)) continue
            painted.delete(key)
            const [x, y] = key.split(":").map(Number)
            terrain.clearRect(x, y, 256, 256)
            cover.globalCompositeOperation = "source-over"
            cover.fillRect(x, y, 256, 256)
            if (!img) drawn.delete(key)
            else {
                terrain.drawImage(img, x, y)
                cover.globalCompositeOperation = "destination-out"
                cover.drawImage(img, x, y)
                drawn.set(key, img)
            }
        }
        control.invalidate()
    }
    const off = control.register("terrain", (ctx) => {
        ctx.drawImage(map, 0, 0)
        const frame = room?.terrainPreview
        if (!frame) return
        ctx.fillStyle = "#060811"
        for (const { x, y, w, h, img } of frame.parts) {
            ctx.fillRect(x, y, w, h)
            if (img) ctx.drawImage(img, x, y, w, h)
        }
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
        map.width = mask.width = 1
    }
    return { destroy, update }
}
