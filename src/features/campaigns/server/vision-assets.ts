import sharp from "sharp"
import { falloff } from "../vision/perception"
import type { Perspective } from "./vision-projection"
import { readAsset } from "./map-assets"
import { snapshot } from "./maps"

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
type Image = Awaited<ReturnType<typeof pixels>>
export async function protectedImage(image: Image, view: Perspective) {
    const { width, height } = image.info
    const data = Buffer.alloc(width * height * 4)
    for (let y = 0; y < height; y += 64) {
        const strip = crop(image, view, 0, y, width, Math.min(64, height - y))
        if (strip.any) (await strip.image.raw().toBuffer()).copy(data, y * width * 4)
    }
    return sharp(data, { raw: { width, height, channels: 4 } })
        .png()
        .toBuffer()
}
export function crop(image: Image, view: Perspective, x = 0, y = 0, width = image.info.width, height = image.info.height) {
    const n = width * height,
        data = Buffer.alloc(n * 4),
        mask = new Uint8Array(n),
        { base, tone } = view
    for (const o of view.observers)
        o.raster(x, y, width, height, (i, d) => {
            if (o.dark && d <= o.dark * o.dark) mask[i] = 2
            else if (!mask[i]) mask[i] = 1
        })
    const channels = new Float32Array(n * 5)
    for (const l of view.lights) {
        if (
            l.origin.x + l.radius < x ||
            l.origin.y + l.radius < y ||
            l.origin.x - l.radius >= x + width ||
            l.origin.y - l.radius >= y + height
        )
            continue
        l.raster(x, y, width, height, (i, d) => {
            if (!mask[i]) return
            const w = l.power * falloff(Math.sqrt(d), l.bright, l.radius),
                k = i * 5
            channels[k] += w * l.color[0]
            channels[k + 1] += w * l.color[1]
            channels[k + 2] += w * l.color[2]
            channels[k + 3] += w
            channels[k + 4] = Math.max(channels[k + 4], w)
        })
    }
    let any = false
    for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
            const index = j * width + i,
                m = mask[index],
                offset = index * 5
            if (!m) continue
            const weight = channels[offset + 3] + base
            if (!weight && m !== 2) continue
            any = true
            const start = ((j + y) * image.info.width + i + x) * 3,
                end = (j * width + i) * 4
            if (!weight)
                data[end] =
                    data[end + 1] =
                    data[end + 2] =
                        Math.round((image.data[start] * 0.299 + image.data[start + 1] * 0.587 + image.data[start + 2] * 0.114) * 0.45)
            else {
                const v = (m === 2 ? 1 : Math.max(0.1, base, channels[offset + 4])) / weight
                for (let k = 0; k < 3; k++) data[end + k] = Math.round(image.data[start + k] * (channels[offset + k] + tone[k] * base) * v)
            }
            data[end + 3] = 255
        }
    return { any, image: sharp(data, { raw: { width, height, channels: 4 } }) }
}
export function tileCache(campaignId: string) {
    let source: Promise<Image> | undefined
    const cache = new Map<string, Promise<Record<string, string>>>()
    const parts = new Map<string, Promise<string>>()
    async function render(view: Perspective, map: { mapId: string; mapVersionId: string }) {
        const image = await (source ??= snapshot(campaignId, map.mapId, map.mapVersionId).then((r) => pixels(r.asset.storageKey)))
        const tiles: Record<string, string> = {},
            size = 256,
            { width, height } = image.info,
            pending: Promise<void>[] = []
        for (let y = 0; y < height; y += size)
            for (let x = 0; x < width; x += size) {
                const touches = (o: Perspective["observers"][number] | Perspective["lights"][number]) =>
                    o.origin.x + o.radius >= x &&
                    o.origin.x - o.radius < x + size &&
                    o.origin.y + o.radius >= y &&
                    o.origin.y - o.radius < y + size
                const observers = view.observers.filter(touches)
                if (!observers.length) continue
                const lights = view.lights.filter(touches)
                if (!view.base && !lights.length && !observers.some((o) => o.dark)) continue
                const key = JSON.stringify([x, y, view.ambient, view.geometryKey, observers, lights])
                let encoded = parts.get(key)
                if (!encoded) {
                    const part = crop(image, view, x, y, Math.min(size, width - x), Math.min(size, height - y))
                    encoded = part.any
                        ? part.image
                              .webp({ quality: 86, effort: 0 })
                              .toBuffer()
                              .then((b) => b.toString("base64"))
                        : Promise.resolve("")
                    if (parts.size >= 128) parts.delete(parts.keys().next().value!)
                    parts.set(key, encoded)
                }
                pending.push(
                    encoded.then((value) => {
                        if (value) tiles[`${x}:${y}`] = value
                    }),
                )
                if (pending.length === 8) await Promise.all(pending.splice(0))
            }
        await Promise.all(pending)
        return tiles
    }
    return async (view: Perspective, map: { mapId: string; mapVersionId: string }) => {
        if (view.empty) return {}
        const key = JSON.stringify([view.ambient, view.observers, view.lights, view.geometryKey])
        const prev = cache.get(key)
        if (prev) return prev
        const tiles = render(view, map)
        if (cache.size >= 4) cache.delete(cache.keys().next().value!)
        cache.set(key, tiles)
        return tiles
    }
}
