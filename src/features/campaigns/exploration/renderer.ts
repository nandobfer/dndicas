import { api } from "@/lib/api"
import type { Manifest } from "./schema"
import type { Frame } from "../maps/renderer"
import type { TableSession } from "../table/realtime/session"
import { isDetailed, type MapSource } from "../maps/map-source"
import { remember, VEIL } from "../vision/light-mask"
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
/** Lembranças refeitas por quadro quando o original chega: cada uma lê os pixels de volta. */
const UPGRADES = 4
/** `still`: imagem estática do mapa, escurecida aqui nos pontos que o servidor informa. */
export function memoryLayer(room: TableSession, paint: () => void, map: Dimensions, still: () => MapSource | undefined) {
    let state: Manifest | undefined,
        as: string | undefined,
        abort = new AbortController(),
        busy = false,
        retry: ReturnType<typeof setTimeout> | undefined,
        retries = 0
    const images = new Map<string, { img: HTMLCanvasElement; revision: number; scale: number; /** Máscara guardada enquanto o bloco veio da miniatura do mapa. */ mask?: HTMLImageElement }>()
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
                    images.set(key, { img: remember(source, map, x, y, img), revision: manifest.parts[key], scale, ...(isDetailed(source) ? {} : { mask: img }) })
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
        // A lembrança anterior fica até a nova chegar: apagá-la antes piscaria o que acabou de sair da visão.
        for (const key of images.keys()) if (next?.parts[key] === undefined) images.delete(key)
    }
    /** O original chegou: refaz, com a mesma máscara autorizada, os blocos visíveis tirados da miniatura. */
    function upgrade(keys: string[]) {
        const source = still()
        if (!source || !isDetailed(source)) return
        const old = keys.filter((key) => images.get(key)?.mask)
        for (const key of old.slice(0, UPGRADES)) {
            const part = images.get(key)!,
                [x, y] = key.split(":").map(Number)
            part.img = remember(source, map, x, y, part.mask!)
            part.mask = undefined
        }
        if (old.length > UPGRADES) paint()
    }
    // A cobertura do jogador é persistente. Já a prévia do mestre usa o Canvas limpo a cada quadro.
    function draw(ctx: CanvasRenderingContext2D, frame: Frame, painted?: Map<string, HTMLCanvasElement>) {
        const rectOf = (key: string) => {
            const [x, y] = key.split(":").map(Number)
            return [x, y, Math.min(256, frame.map.width - x), Math.min(256, frame.map.height - y)] as const
        }
        const near = state && region(frame, state.parts)
        if (near && room.ready && !room.switching) upgrade(near.keys)
        for (const [key, img] of painted ?? [])
            if (images.get(key)?.img !== img) {
                ctx.fillStyle = VEIL
                ctx.fillRect(...rectOf(key))
                painted!.delete(key)
            }
        if (!state || !near || room.switching || !room.ready || !still()) return
        const { scale, keys } = near,
            missing: string[] = []
        for (const key of keys) {
            const part = images.get(key)
            if (!part || part.revision !== state.parts[key] || part.scale > scale) missing.push(key)
            if (part && painted?.get(key) !== part.img) {
                ctx.drawImage(part.img, ...rectOf(key))
                painted?.set(key, part.img)
            }
        }
        if (!busy && retry === undefined && missing.length) void load(state, missing.slice(0, 16), scale)
    }
    return { reset, update, draw }
}
