import type { Control } from "../components/maps/MapViewport"
import type { View } from "../tokens/schema"
import type { Graph } from "../barriers/schema"
import { resolveBlockingSegments } from "../barriers/geometry"
import { spatialIndex } from "../barriers/collision"
import { field } from "./geometry"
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
        const ambient = graph.ambient ?? daylight
        const tree = spatialIndex(resolveBlockingSegments(graph)),
            unit = grid.size / grid.distance
        const paths = new Map<string, { key: string; path: Path2D }>()
        const destroy = control.register("vision", (ctx) => {
            ctx.fillStyle = ambient.color
            ctx.globalAlpha = 0.14
            ctx.globalCompositeOperation = "multiply"
            ctx.fillRect(0, 0, width, height)
            ctx.globalCompositeOperation = "source-over"
            ctx.fillStyle = "#050819"
            ctx.globalAlpha = 0.65 * (1 - (ambient.level === "bright" ? 1 : ambient.level === "dim" ? 0.5 : 0) * ambient.intensity)
            ctx.fillRect(0, 0, width, height)
            ctx.globalCompositeOperation = "screen"
            const active = new Set<string>()
            for (const t of items()) {
                const l = t.light
                if (!l?.enabled || !l.intensity || t.missing) continue
                active.add(t.id)
                const { x, y } = t.position,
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
                const g = ctx.createRadialGradient(x, y, 0, x, y, radius)
                g.addColorStop(0, l.color + "aa")
                g.addColorStop((l.bright * unit) / radius, l.color + "60")
                g.addColorStop(1, l.color + "00")
                ctx.fillStyle = g
                ctx.globalAlpha = l.intensity
                ctx.fill(cached.path)
            }
            for (const id of paths.keys()) if (!active.has(id)) paths.delete(id)
        })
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
        for (const { x, y, img } of frame.parts) {
            ctx.fillRect(x, y, Math.min(256, width - x), Math.min(256, height - y))
            if (img) ctx.drawImage(img, x, y)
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
