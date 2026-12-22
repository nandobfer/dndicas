import sharp from "sharp"
import type { Perspective } from "./vision-projection"
import { readAsset } from "./map-assets"
import { snapshot } from "./maps"
import { cropRaw, previewStep, rasterVisibility as rasterize, sceneOf, type Prepared, type Rect } from "./vision-raster"
import { visionPool } from "./vision-pool"
import type { EncodeResult, PreviewRegion, PreviewResult, TilesResult } from "./vision-worker"

export async function pixels(key: string, check?: () => Promise<void>) {
    const stream = await readAsset(key)
    try {
        await check?.()
    } catch (error) {
        await stream.cancel()
        throw error
    }
    return sharp(await new Response(stream).arrayBuffer())
        .autoOrient()
        .flatten({ background: "#060811" })
        .toColourspace("srgb")
        .raw()
        .toBuffer({ resolveWithObject: true })
}
type Image = { data: Uint8Array; info: { width: number; height: number } }
/** Tempos e contagens de uma atualização de luz ou reconstrução, sem dado do mapa. */
export type VisionMetrics = {
    rasterMs: number
    encodeMs: number
    queueMs: number
    tiles: number
    rendered: number
    cached: number
    pixels: number
    step: number
    mode: "worker" | "process"
}
/** Bloco da prévia de luz: retângulo `r` no mapa e a imagem reduzida (`""` = retângulo escuro). */
export type PreviewPart = { r: Rect; d: string }
/** Prévia ainda sem compressão. `signature` igual = mesmos pixels nos mesmos retângulos. */
export type PreviewRaster = { lights: string; grid: string; signature: string; parts: Record<string, PreviewRegion> }
export async function protectedImage(image: Image, view: Perspective) {
    const { width, height } = image.info
    const data = Buffer.alloc(width * height * 4)
    for (let y = 0; y < height; y += 64) {
        const strip = crop(image, view, 0, y, width, Math.min(64, height - y))
        if (strip.any) strip.data.copy(data, y * width * 4)
    }
    return sharp(data, { raw: { width, height, channels: 4 } })
        .png()
        .toBuffer()
}
export function crop(
    image: Image,
    view: Perspective,
    x = 0,
    y = 0,
    width = image.info.width,
    height = image.info.height,
    allowed?: Uint8Array,
) {
    const key = `${x}:${y}:${width}:${height}`
    const prepared = preparedTiles.get(view)
    const ready = prepared?.get(key)
    prepared?.delete(key)
    const { any, data } = cropRaw(image, view, [x, y, width, height], 1, allowed, ready)
    return { any, data, image: sharp(data, { raw: { width, height, channels: 4 } }) }
}
// A projeção confirmada pode ser reutilizada pela sala. Limite por perspectiva
// para que a rasterização de um mapa grande não retenha todos os canais.
const preparedTiles = new WeakMap<Perspective, Map<string, Prepared>>()
export function discoveryMask(view: Perspective, x: number, y: number, width: number, height: number) {
    const tiles = preparedTiles.get(view) ?? new Map<string, Prepared>()
    const data = rasterVisibility(view, x, y, width, height)
    if (tiles.size < 8) {
        tiles.set(`${x}:${y}:${width}:${height}`, data)
        preparedTiles.set(view, tiles)
    }
    return data.mask
}
export function rasterVisibility(view: Perspective, x: number, y: number, width: number, height: number) {
    return rasterize(view, [x, y, width, height])
}
export function tileKey(view: Perspective, x: number, y: number, size: number) {
    const touches = (o: Perspective["observers"][number] | Perspective["lights"][number]) =>
        o.origin.x + o.radius >= x && o.origin.x - o.radius < x + size && o.origin.y + o.radius >= y && o.origin.y - o.radius < y + size
    const observers = view.observers.filter(touches)
    if (!observers.length) return
    const lights = view.lights.filter(touches)
    if (!view.base && !lights.length && !observers.some((o) => o.dark)) return
    const local = (o: (typeof observers)[number] | (typeof lights)[number]) => [o, o.blockers(x, y, size)]
    return JSON.stringify([x, y, view.base, view.tone, observers.map(local), lights.map(local)])
}
/** Caixa (inteira) das luzes que entraram, saíram ou mudaram na prévia. */
export function changedLights(before: Perspective["lights"], after: Perspective["lights"]) {
    const keys = (list: Perspective["lights"]) => new Map(list.map((l) => [JSON.stringify(l), l]))
    const a = keys(before),
        b = keys(after)
    const changed = [...[...a].filter(([k]) => !b.has(k)), ...[...b].filter(([k]) => !a.has(k))].map(([, l]) => l)
    if (!changed.length) return
    return {
        left: Math.floor(Math.min(...changed.map((l) => l.origin.x - l.radius))),
        top: Math.floor(Math.min(...changed.map((l) => l.origin.y - l.radius))),
        right: Math.ceil(Math.max(...changed.map((l) => l.origin.x + l.radius))),
        bottom: Math.ceil(Math.max(...changed.map((l) => l.origin.y + l.radius))),
    }
}
/**
 * Prévia de luz durante o gesto: só a região das luzes que mudaram, em resolução reduzida, recortada
 * aos pontos alterados. Blocos sem mudança ficam de fora; os pontos fora do recorte confirmado nunca aparecem.
 * `frame`: composições que definem a área e a grade; com o mesmo `frame`, recortes de luzes diferentes são comparáveis.
 * `known`: recortes já prontos da mesma perspectiva; com luzes, área e grade iguais, o pronto é devolvido.
 */
export async function rasterPreview(
    image: Image,
    view: Perspective,
    lights: Perspective["lights"],
    keys: string[],
    metrics?: VisionMetrics,
    frame: Perspective["lights"][] = [lights],
    known: PreviewRaster[] = [],
): Promise<PreviewRaster> {
    const next = { ...view, lights },
        framed = frame.map((lights) => ({ ...view, lights })),
        empty: PreviewRaster = { lights: JSON.stringify(lights), grid: "", signature: "[]", parts: {} },
        boxes = frame.flatMap((lights) => changedLights(view.lights, lights) ?? [])
    if (!boxes.length) return empty
    const box = {
        left: Math.min(...boxes.map((b) => b.left)),
        top: Math.min(...boxes.map((b) => b.top)),
        right: Math.max(...boxes.map((b) => b.right)),
        bottom: Math.max(...boxes.map((b) => b.bottom)),
    }
    const regions: [string, Rect][] = []
    for (const key of keys) {
        const [x, y] = key.split(":").map(Number)
        const confirmed = tileKey(view, x, y, 256)
        if (framed.every((v) => tileKey(v, x, y, 256) === confirmed)) continue
        const left = Math.max(x, box.left),
            top = Math.max(y, box.top),
            right = Math.min(x + 256, image.info.width, box.right),
            bottom = Math.min(y + 256, image.info.height, box.bottom)
        if (right > left && bottom > top) regions.push([key, [left, top, right - left, bottom - top]])
    }
    if (!regions.length) return empty
    const step = previewStep(regions.reduce((n, [, r]) => n + r[2] * r[3], 0)),
        grid = JSON.stringify([step, regions]),
        ready = known.find((r) => r.grid === grid && r.lights === empty.lights)
    if (metrics) metrics.step = step
    if (ready) return ready
    const pool = visionPool(),
        id = pool.register(image),
        scene = sceneOf(view),
        nextScene = sceneOf(next)
    const rendered = await Promise.all(
        regions.map(async ([key, rect]) => {
            const run = await pool.run<PreviewResult>({ kind: "preview", image: id, scene, next: nextScene, rect, step }, "preview")
            if (metrics) {
                metrics.rasterMs += run.result.rasterMs
                metrics.queueMs += run.queueMs
                metrics.pixels += run.result.pixels
                metrics.mode = run.mode
            }
            return [key, run.result.region] as const
        }),
    )
    const parts = rendered.flatMap(([key, region]) => (region ? [[key, region] as const] : []))
    return {
        ...empty,
        grid,
        signature: JSON.stringify(parts.map(([key, { r, width, height, hash }]) => [key, r, width, height, hash])),
        parts: Object.fromEntries(parts),
    }
}
/** Comprime a prévia escolhida para envio. */
export async function encodePreview(image: Image, raster: PreviewRaster, metrics?: VisionMetrics): Promise<Record<string, PreviewPart>> {
    const pool = visionPool(),
        id = pool.register(image)
    return Object.fromEntries(
        await Promise.all(
            Object.entries(raster.parts).map(async ([key, { r, width, height, data }]) => {
                if (!data) return [key, { r, d: "" }] as const
                const run = await pool.run<EncodeResult>({ kind: "encode", image: id, data, width, height }, "preview")
                if (metrics) {
                    metrics.encodeMs += run.result.encodeMs
                    metrics.queueMs += run.queueMs
                }
                return [key, { r, d: run.result.d }] as const
            }),
        ),
    )
}
/** Blocos por tarefa da reconstrução: um mapa grande não monopoliza um worker. */
const TILES_PER_TASK = 8
export function tileCache(campaignId: string) {
    let source: Promise<Image> | undefined,
        imageId: string | undefined,
        disposed = false
    const cache = new Map<string, Promise<Record<string, string>>>()
    const parts = new Map<string, Promise<string>>()
    const pool = visionPool()
    async function load(map: { mapId: string; mapVersionId: string }) {
        source ??= snapshot(campaignId, map.mapId, map.mapVersionId)
            .then((r) => pixels(r.asset.storageKey))
            .then((img) => {
                if (!disposed) imageId = pool.register(img)
                return img
            })
        return source
    }
    async function render(view: Perspective, map: { mapId: string; mapVersionId: string }, metrics?: VisionMetrics) {
        const img = await load(map)
        if (disposed) throw Error("sala encerrada")
        const id = imageId ?? (imageId = pool.register(img))
        const tiles: Record<string, string> = {},
            size = 256,
            { width, height } = img.info,
            scene = sceneOf(view),
            waiting: Promise<void>[] = []
        let batch: { key: string; rect: Rect; prepared?: Prepared; done: PromiseWithResolvers<string> }[] = []
        const flush = () => {
            if (!batch.length) return
            const items = batch
            batch = []
            const prepared = items.map((i) => i.prepared)
            const transfer = prepared.flatMap((p) => (p ? [p.mask.buffer as ArrayBuffer, p.channels.buffer as ArrayBuffer] : []))
            pool.run<TilesResult>({ kind: "tiles", image: id, scene, rects: items.map((i) => i.rect), prepared }, "tiles", transfer).then(
                (run) => {
                    if (metrics) {
                        metrics.rasterMs += run.result.rasterMs
                        metrics.encodeMs += run.result.encodeMs
                        metrics.queueMs = Math.max(metrics.queueMs, run.queueMs)
                        metrics.mode = run.mode
                    }
                    items.forEach((i, n) => i.done.resolve(run.result.tiles[n]))
                },
                (error: Error) => {
                    for (const i of items) {
                        // Falha não fica no cache: a próxima reconstrução tenta de novo.
                        if (parts.get(i.key) === i.done.promise) parts.delete(i.key)
                        i.done.reject(error)
                    }
                },
            )
        }
        if (metrics) metrics.mode = pool.mode
        for (let y = 0; y < height; y += size)
            for (let x = 0; x < width; x += size) {
                const key = tileKey(view, x, y, size)
                if (!key) continue
                let encoded = parts.get(key)
                if (metrics) metrics[encoded ? "cached" : "rendered"]++
                if (!encoded) {
                    const rect: Rect = [x, y, Math.min(size, width - x), Math.min(size, height - y)],
                        ready = preparedTiles.get(view),
                        name = rect.join(":"),
                        prepared = ready?.get(name),
                        done = Promise.withResolvers<string>()
                    ready?.delete(name)
                    batch.push({ key, rect, prepared, done })
                    if (batch.length === TILES_PER_TASK) flush()
                    encoded = done.promise
                    if (parts.size >= 128) parts.delete(parts.keys().next().value!)
                    parts.set(key, encoded)
                }
                waiting.push(
                    encoded.then((value) => {
                        if (value) tiles[`${x}:${y}`] = value
                    }),
                )
            }
        flush()
        await Promise.all(waiting)
        return tiles
    }
    async function get(view: Perspective, map: { mapId: string; mapVersionId: string }, metrics?: VisionMetrics) {
        if (view.empty) return {}
        const key = view.scopeKey
        const prev = cache.get(key)
        if (prev) return prev
        const tiles = render(view, map, metrics)
        if (cache.size >= 4) cache.delete(cache.keys().next().value!)
        cache.set(key, tiles)
        // Falha não fica no cache do escopo.
        tiles.catch(() => {
            if (cache.get(key) === tiles) cache.delete(key)
        })
        return tiles
    }
    return Object.assign(get, {
        async raster(
            view: Perspective,
            lights: Perspective["lights"],
            keys: string[],
            metrics?: VisionMetrics,
            frame?: Perspective["lights"][],
            known?: PreviewRaster[],
        ): Promise<PreviewRaster> {
            if (!source || disposed) return { lights: "", grid: "", signature: "[]", parts: {} }
            return rasterPreview(await source, view, lights, keys, metrics, frame, known)
        },
        async encode(raster: PreviewRaster, metrics?: VisionMetrics) {
            if (!source || disposed) return {}
            return encodePreview(await source, raster, metrics)
        },
        /** Libera o snapshot dos workers e os caches no fechamento da sala. */
        dispose() {
            disposed = true
            if (imageId) pool.release(imageId)
            imageId = undefined
            cache.clear()
            parts.clear()
        },
    })
}
