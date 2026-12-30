import { isAxiosError } from "axios"
import { api } from "@/lib/api"
import type { Manifest } from "./schema"
import type { FogScene } from "../engine/fog"
import type { Handle, Track } from "../engine/resources"
import type { Frame } from "../maps/renderer"
import type { Box } from "../maps/invalidation"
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
/** Divisor da menor resolução que o servidor entrega. */
const COARSEST = 4
/** Parte do orçamento que as lembranças da tela procuram ocupar: o resto fica para as regiões do mapa. */
const SHARE = 0.5
type Part = { img: HTMLCanvasElement; revision: number; scale: number; /** De `FogScene.origin`: o bloco sai se o motor que o compôs falhar. */ origin?: number; /** Máscara guardada enquanto o bloco veio da miniatura do mapa. */ mask?: HTMLImageElement }
/** O servidor respondeu que não: o acesso, a publicação ou o escopo mudou. Queda, prazo e 5xx não dizem nada sobre o acesso. */
const denied = (error: unknown) => {
    const status = isAxiosError(error) ? (error.response?.status ?? 0) : 0
    return error instanceof Expired || (status >= 400 && status < 500 && status !== 408 && status !== 429)
}
/** O manifesto vigente é de outro escopo. */
class Expired extends Error {}
/** Recusas seguidas até pedir uma nova sincronização da mesa. */
const RESYNC_AFTER = 3
/** `still`: imagem estática do mapa, escurecida aqui nos pontos que o servidor informa. */
export function memoryLayer(room: TableSession, paint: () => void, map: Dimensions, still: () => MapSource | undefined, track?: Track, fog?: FogScene) {
    let state: Manifest | undefined,
        as: string | undefined,
        abort = new AbortController(),
        busy = false,
        retry: ReturnType<typeof setTimeout> | undefined,
        retries = 0,
        /** Recusas seguidas do servidor. */
        refusals = 0
    const images = new Map<string, Part>()
    /** Lugar de cada bloco no orçamento, desde antes do pedido. Sem ele, o bloco não é pedido nem guardado: fica coberto. */
    const places = new Map<string, Handle>()
    /** Custo de cada bloco que ainda está sendo pedido. O lugar dele não encolhe até o pedido terminar. */
    const pending = new Map<string, number>()
    /** A máscara guardada tem o tamanho do bloco e ocupa outro tanto. */
    const weigh = ({ img, mask }: Pick<Part, "img" | "mask">) => img.width * img.height * 4 * (mask ? 2 : 1)
    function sizeAt(key: string, scale: number) {
        const [x, y] = key.split(":").map(Number)
        return Math.ceil(Math.min(256, map.width - x) / scale) * Math.ceil(Math.min(256, map.height - y) / scale) * 4
    }
    /** O que o bloco ocupará quando chegar: da miniatura, a máscara também fica guardada. */
    function costAt(key: string, scale: number) {
        const source = still()
        return sizeAt(key, scale) * (source && !isDetailed(source) ? 2 : 1)
    }
    function admit(key: string, scale: number) {
        if (!track) return true
        const part = images.get(key),
            cost = costAt(key, scale),
            // A lembrança anterior ocupa o lugar dela até a nova chegar.
            bytes = Math.max(cost, part ? weigh(part) : 0),
            own = places.get(key)
        if (own) {
            if (!own.resize(bytes)) return false
        } else {
            const held = track("exploration", bytes, () => {
                places.delete(key)
                pending.delete(key)
                images.delete(key)
            })
            if (!held) return false
            places.set(key, held)
        }
        pending.set(key, cost)
        return true
    }
    /** Compõe pelo motor da mesa, se houver, e guarda quem respondeu. */
    function compose(source: MapSource, key: string, mask: HTMLImageElement, refining = false) {
        const [x, y] = key.split(":").map(Number),
            img = remember(source, map, x, y, mask, fog && ((pixels, bits) => fog.darken(pixels, bits, refining)))
        return { img, origin: fog?.origin }
    }
    function drop(key: string) {
        images.delete(key)
        places.get(key)?.release()
        places.delete(key)
        pending.delete(key)
    }
    /** O pedido terminou: devolve o lugar de quem não chegou e acerta o dos outros. */
    function settle(keys: string[]) {
        for (const key of keys) {
            pending.delete(key)
            const part = images.get(key)
            if (part) places.get(key)?.resize(weigh(part))
            else drop(key)
        }
    }
    function reset() {
        abort.abort()
        abort = new AbortController()
        busy = false
        clearTimeout(retry)
        retry = undefined
        retries = refusals = 0
        for (const key of [...images.keys(), ...places.keys()]) drop(key)
        state = undefined
    }
    async function load(manifest: Manifest, keys: string[], scale: number) {
        const { signal } = abort,
            { presentation } = room,
            /** O pedido ainda é desta apresentação da mesa. */
            stands = () => !signal.aborted && room.presentation === presentation,
            url = `${room.base}/exploration`,
            headers = { "X-Scene": room.sceneId }
        busy = true
        try {
            if (refusals) {
                // Uma mudança legítima no meio da leitura também é recusada: só o manifesto vigente diz se o escopo ainda vale.
                const { data } = await api.get(url, { signal, headers, params: { as, version: room.version } })
                if ((data.data as Manifest).scope !== manifest.scope) throw new Expired()
            }
            const data: Record<string, string> = (
                await api.get(url, {
                    signal,
                    headers,
                    params: { as, version: room.version, scope: manifest.scope, keys: keys.join(","), scale },
                })
            ).data.data
            await Promise.all(
                keys.map(async (key) => {
                    const img = new Image()
                    img.src = "data:image/webp;base64," + data[key]
                    await img.decode()
                    const source = still()
                    if (!source || !stands() || state?.parts[key] !== manifest.parts[key]) return
                    // Cedeu o lugar enquanto era pedido.
                    if (track && !places.has(key)) return
                    const part: Part = { ...compose(source, key, img), revision: manifest.parts[key], scale, ...(isDetailed(source) ? {} : { mask: img }) }
                    if (places.get(key)?.resize(weigh(part)) === false) return
                    images.set(key, part)
                }),
            )
            if (!signal.aborted) retries = refusals = 0
        } catch (error) {
            if (!signal.aborted) {
                if (denied(error)) {
                    // Cobre já na primeira: a conferência seguinte pode cair, e nada diria quando esconder. Só uma leitura autorizada devolve.
                    for (const key of [...images.keys()]) drop(key)
                    if (++refusals === RESYNC_AFTER) room.resync?.()
                }
                // Pedir a sincronização pode ter desmontado esta camada.
                if (signal.aborted) return
                const delay = ++retries <= 3 ? 300 * retries : 10000
                retry = setTimeout(() => {
                    if (signal.aborted) return
                    retry = undefined
                    paint()
                }, delay)
            }
        } finally {
            if (!signal.aborted) {
                settle(keys)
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
        for (const key of [...images.keys()]) if (next?.parts[key] === undefined) drop(key)
    }
    /** O original chegou: refaz, com a mesma máscara autorizada, os blocos visíveis tirados da miniatura. */
    function upgrade(keys: string[]) {
        const source = still()
        if (!source || !isDetailed(source)) return
        const old = keys.filter((key) => images.get(key)?.mask)
        for (const key of old.slice(0, UPGRADES)) {
            const part = images.get(key)!
            try {
                Object.assign(part, compose(source, key, part.mask!, true))
            } catch {
                // Nem o clássico respondeu: o bloco fica coberto e volta a ser pedido.
                drop(key)
                continue
            }
            part.mask = undefined
            places.get(key)?.resize(Math.max(weigh(part), pending.get(key) ?? 0))
        }
        if (old.length > UPGRADES) paint()
    }
    /**
     * A cobertura do jogador é persistente. Já a prévia do mestre usa o Canvas limpo a cada quadro. Devolve os trechos de `painted` que
     * mudaram, inclusive os que voltaram a ficar cobertos.
     */
    function draw(ctx: CanvasRenderingContext2D, frame: Frame, painted?: Map<string, HTMLCanvasElement>) {
        const changed: Box[] = []
        const rectOf = (key: string) => {
            const [x, y] = key.split(":").map(Number)
            return [x, y, Math.min(256, frame.map.width - x), Math.min(256, frame.map.height - y)] as const
        }
        const near = state && region(frame, state.parts)
        if (near && room.ready && !room.switching) upgrade(near.keys)
        // O motor falhou depois de compor estes: nada do que ele pintou fica na tela.
        if (fog) for (const [key, { origin }] of [...images]) if (origin !== undefined && !fog.holds(origin)) drop(key)
        for (const [key, img] of painted ?? [])
            if (images.get(key)?.img !== img) {
                ctx.fillStyle = VEIL
                ctx.fillRect(...rectOf(key))
                painted!.delete(key)
                changed.push(rectOf(key))
            }
        if (!state || !near || room.switching || !room.ready || !still()) return changed
        const { keys } = near,
            onScreen = new Set(keys)
        // Fora da tela, o bloco pode sair para dar lugar a outra coisa. Ele volta a ser pedido quando aparecer.
        for (const [key, held] of places) held.shown(onScreen.has(key))
        for (const key of keys) {
            const part = images.get(key)
            if (part && painted?.get(key) !== part.img) {
                ctx.drawImage(part.img, ...rectOf(key))
                painted?.set(key, part.img)
                changed.push(rectOf(key))
            }
        }
        if (!busy && retry === undefined) request(state, near)
        return changed
    }
    /** Pede o que falta na maior resolução que cabe. O que não couber em nenhuma fica coberto e é tentado de novo no próximo desenho. */
    function request(manifest: Manifest, { keys, scale }: ReturnType<typeof region>) {
        const target = track?.limit ? track.limit() * SHARE : Infinity
        // O bloco já refeito do original não guarda máscara, mesmo que o mapa tenha voltado à miniatura.
        const cost = (key: string, at: number) => {
            const part = images.get(key)
            return part && !part.mask && part.revision === manifest.parts[key] ? sizeAt(key, at) : costAt(key, at)
        }
        let step = scale
        while (step < COARSEST && keys.reduce((sum, key) => sum + cost(key, step), 0) > target) step *= 2
        for (let at = step; at <= COARSEST; at *= 2) {
            const batch: string[] = []
            let full = false
            for (const key of keys) {
                if (batch.length === 16) break
                const part = images.get(key),
                    current = part?.revision === manifest.parts[key]
                // Nítida demais para o orçamento, ela também é trocada pela menor.
                if (part && current && part.scale <= at && !(step > scale && part.scale < step)) continue
                if (full && !(part && part.scale <= at)) continue
                if (admit(key, at)) batch.push(key)
                else full = true
            }
            if (batch.length) return void load(manifest, batch, at)
        }
    }
    return {
        reset,
        update,
        draw,
        /** Fim da camada. */
        destroy() {
            reset()
            fog?.release()
        },
    }
}
