import { api } from "@/lib/api"
import type { Manifest } from "./schema"
import type { Frame } from "../maps/renderer"
import type { TableSession } from "../table/realtime/session"
import { remember, type MapSource } from "../vision/light-mask"
import type { Dimensions } from "../maps/schema"

export function region({ camera: c, view }: Pick<Frame, "camera" | "view">, parts: Manifest["parts"]) {
    const scale = c.zoom <= 0.25 ? 4 : c.zoom <= 0.5 ? 2 : 1
    const keys = Object.keys(parts).filter((k) => {
        const [x, y] = k.split(":").map(Number)
        return (
            x + 512 >= -c.x / c.zoom &&
            y + 512 >= -c.y / c.zoom &&
            x - 256 <= (view.width - c.x) / c.zoom &&
            y - 256 <= (view.height - c.y) / c.zoom
        )
    })
    return { scale, keys }
}
/** `still`: imagem estática do mapa, escurecida aqui nos pontos que o servidor informa. */
export function memoryLayer(room: TableSession, paint: () => void, map: Dimensions, still: () => MapSource | undefined) {
    let state: Manifest | undefined,
        as: string | undefined,
        abort = new AbortController(),
        busy = false,
        retry: ReturnType<typeof setTimeout> | undefined,
        retries = 0
    const images = new Map<string, { img: HTMLCanvasElement; revision: number; scale: number }>()
    function reset() {
        abort.abort()
        abort = new AbortController()
        busy = false
        clearTimeout(retry)
        retry = undefined
        retries = 0
        images.clear()
        state = undefined
    }
    async function load(manifest: Manifest, keys: string[], scale: number) {
        const { signal } = abort
        busy = true
        try {
            const data: Record<string, string> = (
                await api.get(`${room.base}/exploration`, {
                    signal,
                    params: { as, version: room.version, scope: manifest.scope, keys: keys.join(","), scale },
                })
            ).data.data
            await Promise.all(
                keys.map(async (key) => {
                    const img = new Image()
                    img.src = "data:image/webp;base64," + data[key]
                    await img.decode()
                    const source = still()
                    if (!source || signal.aborted || state?.parts[key] !== manifest.parts[key]) return
                    const [x, y] = key.split(":").map(Number)
                    images.set(key, { img: remember(source, map, x, y, img), revision: manifest.parts[key], scale })
                }),
            )
            if (!signal.aborted) retries = 0
        } catch {
            if (!signal.aborted) {
                const delay = ++retries <= 3 ? 300 * retries : 10000
                retry = setTimeout(() => {
                    if (signal.aborted) return
                    retry = undefined
                    paint()
                }, delay)
            }
        } finally {
            if (!signal.aborted) {
                busy = false
                paint()
            }
        }
    }
    function update(next?: Manifest, target?: string) {
        if (next?.scope !== state?.scope || target !== as) reset()
        if (next?.revision !== state?.revision) {
            clearTimeout(retry)
            retry = undefined
            retries = 0
        }
        state = next
        as = target
        for (const [key, i] of images) if (i.revision !== next?.parts[key]) images.delete(key)
    }
    // A máscara do jogador é persistente. Já a prévia do mestre usa o Canvas limpo a cada quadro.
    function draw(ctx: CanvasRenderingContext2D, frame: Frame, painted?: Map<string, HTMLCanvasElement>) {
        if (!state || room.switching || !room.ready || !still()) return
        const { scale, keys } = region(frame, state.parts),
            missing: string[] = []
        for (const key of keys) {
            const part = images.get(key)
            if (!part || part.scale > scale) missing.push(key)
            if (part && painted?.get(key) !== part.img) {
                const [x, y] = key.split(":").map(Number)
                ctx.drawImage(part.img, x, y, Math.min(256, frame.map.width - x), Math.min(256, frame.map.height - y))
                painted?.set(key, part.img)
            }
        }
        if (!busy && retry === undefined && missing.length) void load(state, missing.slice(0, 16), scale)
    }
    return { reset, update, draw }
}
