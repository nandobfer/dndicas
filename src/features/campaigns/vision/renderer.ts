import type { Control } from "../components/maps/MapViewport"
import type { View } from "../tokens/schema"
import type { Graph } from "../barriers/schema"
import { resolveBlockingSegments } from "../barriers/geometry"
import { spatialIndex } from "../barriers/collision"
import { cssColor, masterFloor, masterTile } from "./master-light"
import { touches, type LightSource, type Rect } from "./light-channels"
import { lightFields } from "./perception"
import type { Grid } from "../maps/schema"
import { daylight } from "./schema"
import type { TableSession } from "../table/realtime/session"
import { memoryLayer } from "../exploration/renderer"
import type { Manifest } from "../exploration/schema"

export const blankMap = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
const block = 256,
    /** Pontos de luz calculados por quadro. O que exceder sai em resolução menor e é refinado nos quadros seguintes. */
    budget = 2 * block * block,
    /** Pixels do Canvas de luz. O Safari do iOS não desenha acima de 16.777.216, e o mapa pode ter 32 milhões. */
    surface = 8000000

type Job = { id: string; key: string; rect: Rect; near: LightSource[] }
/** Trecho do mapa coberto pelo Canvas de luz, em blocos inteiros. Cada pixel do Canvas vale `scale` pixels do mapa. */
type Region = { rect: Rect; scale: number }

/** Luz do mestre: calculada por blocos do mapa e aplicada de uma vez com `multiply`, como no recorte do jogador (`cropRaw`). */
function masterLight(control: Control, graph: Graph, grid: Grid, width: number, height: number, items: () => View[]) {
    const ambient = graph.ambient ?? daylight,
        floor = masterFloor(ambient),
        neutral = floor.every((channel) => channel === 1),
        shadow = cssColor(floor)
    const tree = spatialIndex(resolveBlockingSegments(graph)),
        unit = grid.size / grid.distance
    const sources = new Map<string, { key: string; light?: LightSource }>(),
        blocks = new Map<string, { key: string; step: number }>()
    let map: HTMLCanvasElement | undefined, draft: HTMLCanvasElement | undefined, region: Region | undefined
    function release() {
        for (const canvas of [map, draft]) if (canvas) canvas.width = canvas.height = 1
        map = draft = region = undefined
        blocks.clear()
    }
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
    /** Leva o Canvas de luz para outro trecho ou escala e aproveita os blocos já calculados. */
    function place(next: Region) {
        const canvas = document.createElement("canvas"),
            [x, y, w, h] = next.rect,
            { scale } = next
        canvas.width = Math.ceil(w / scale)
        canvas.height = Math.ceil(h / scale)
        const shade = canvas.getContext("2d")!
        shade.fillStyle = shadow
        shade.fillRect(0, 0, canvas.width, canvas.height)
        if (map && region) {
            const [ox, oy, ow, oh] = region.rect,
                from = region.scale
            shade.drawImage(map, 0, 0, ow / from, oh / from, (ox - x) / scale, (oy - y) / scale, ow / scale, oh / scale)
            map.width = map.height = 1
        }
        for (const [id, done] of blocks) {
            const [bx, by] = id.split(":").map(Number)
            if (bx < x || by < y || bx >= x + w || by >= y + h) blocks.delete(id)
            else done.step = Math.max(done.step, scale)
        }
        map = canvas
        region = next
        return canvas
    }
    function paint(shade: CanvasRenderingContext2D, { rect: [left, top, width, height], scale }: Region, jobs: Job[], step: number) {
        let target = shade
        if (step > scale) {
            // Um só rascunho reduzido por quadro: copiar um canvas por bloco travava o arraste de uma luz.
            draft ??= document.createElement("canvas")
            draft.width = Math.ceil(width / step)
            draft.height = Math.ceil(height / step)
            target = draft.getContext("2d", { willReadFrequently: true })!
        }
        for (const { id, key, rect, near } of jobs) {
            const tile = masterTile(near, ambient, rect, step)
            target.putImageData(new ImageData(tile.data, tile.width, tile.height), (rect[0] - left) / step, (rect[1] - top) / step)
            blocks.set(id, { key, step })
        }
        if (step > scale)
            for (const { rect } of jobs) {
                const x = rect[0] - left,
                    y = rect[1] - top,
                    [, , w, h] = rect
                shade.drawImage(draft!, x / step, y / step, w / step, h / step, x / scale, y / scale, w / scale, h / scale)
            }
    }
    const off = control.register("vision", (ctx, { camera: c, view }) => {
        const lights = read()
        ctx.globalCompositeOperation = "multiply"
        if (!lights.size) {
            release()
            ctx.fillStyle = shadow
            if (!neutral) ctx.fillRect(0, 0, width, height)
            return
        }
        const start = (offset: number) => Math.max(0, Math.floor(-offset / c.zoom / block) * block),
            left = start(c.x),
            top = start(c.y),
            right = Math.min(width, Math.ceil((view.width - c.x) / c.zoom / block) * block),
            bottom = Math.min(height, Math.ceil((view.height - c.y) / c.zoom / block) * block)
        if (right <= left || bottom <= top) return
        let want = c.zoom <= 0.25 ? 4 : c.zoom <= 0.5 ? 2 : 1
        while (((right - left) / want) * ((bottom - top) / want) > surface) want *= 2
        const held = region?.scale === want ? region.rect : undefined
        const canvas =
            map && held && left >= held[0] && top >= held[1] && right <= held[0] + held[2] && bottom <= held[1] + held[3]
                ? map
                : place({ rect: [left, top, right - left, bottom - top], scale: want })
        const area = region!,
            [ox, oy] = area.rect,
            shade = canvas.getContext("2d")!,
            cost = (step: number) => (block / step) ** 2
        shade.fillStyle = shadow
        const changed: Job[] = [],
            coarse: Job[] = []
        for (let y = top; y < bottom; y += block)
            for (let x = left; x < right; x += block) {
                const id = `${x}:${y}`,
                    rect: Rect = [x, y, Math.min(block, width - x), Math.min(block, height - y)],
                    near = [...lights].filter(([, light]) => touches(light, rect)),
                    key = near.map(([name]) => name).join("|"),
                    done = blocks.get(id)
                const job = { id, key, rect, near: near.map(([, light]) => light) }
                if (key !== (done?.key ?? "")) {
                    if (near.length) changed.push(job)
                    else {
                        shade.fillRect((x - ox) / want, (y - oy) / want, rect[2] / want, rect[3] / want)
                        blocks.delete(id)
                    }
                } else if (done && done.step > want) coarse.push(job)
            }
        let step = want
        while (step < 16 && changed.length * cost(step) > budget) step *= 2
        const room = Math.floor((budget - changed.length * cost(step)) / cost(want)),
            // Com a luz em movimento, o próximo quadro troca estes blocos de novo: refine só depois que ela parar.
            refined = changed.length ? [] : coarse.slice(0, room)
        if (changed.length) paint(shade, area, changed, step)
        if (refined.length) paint(shade, area, refined, want)
        const pending = step > want || refined.length < coarse.length
        const w = right - left,
            h = bottom - top
        ctx.drawImage(canvas, (left - ox) / want, (top - oy) / want, w / want, h / want, left, top, w, h)
        if (pending) control.invalidate()
    })
    function destroy() {
        off()
        release()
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
