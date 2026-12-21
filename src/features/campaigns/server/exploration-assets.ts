import sharp from "sharp"
import { Parts } from "../models/exploration"
import { contains, emptyMask, merge } from "../exploration/mask"
import type { Ambient } from "../vision/schema"
import { pixels } from "./vision-assets"
import { unpack, type memoryFor } from "./exploration"
type Memory = Awaited<ReturnType<typeof memoryFor>>
type Image = Awaited<ReturnType<typeof pixels>>
let source: { key: string; image: Promise<Image> } | undefined
function baseImage(key: string) {
    if (source?.key === key) return source.image
    const image = pixels(key).catch((e) => {
        if (source?.image === image) source = undefined
        throw e
    })
    source = { key, image }
    return image
}
export function darken(image: Image, bits: Buffer, x: number, y: number) {
    const width = Math.min(256, image.info.width - x),
        height = Math.min(256, image.info.height - y)
    const data = Buffer.alloc(width * height * 4)
    for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
            if (!contains(bits, j * 256 + i)) continue
            const src = ((y + j) * image.info.width + x + i) * 3,
                dst = (j * width + i) * 4
            const gray = (image.data[src] * 0.3 + image.data[src + 1] * 0.59 + image.data[src + 2] * 0.11) * 0.31
            data[dst] = 14 + gray
            data[dst + 1] = 18 + gray
            data[dst + 2] = 28 + gray
            data[dst + 3] = 255
        }
    return sharp(data, { raw: { width, height, channels: 4 } })
}
const encoded = new Map<string, string>()
export async function remembered(memory: Memory, ambient: Ambient, keys: string[], scale: number) {
    const coords = keys.map((key) => {
        const [x, y] = key.split(":").map(Number)
        return { x, y }
    })
    const rows = await Parts.find({ ...memory.filter, $or: coords })
    const result: Record<string, string> = {}
    if (!rows.length) return result
    for (const row of rows) {
        const { x, y } = row,
            key = `${x}:${y}`,
            cacheKey = `${memory.manifest.scope}:${key}:${row.revision}:${scale}`
        const cached = encoded.get(cacheKey)
        if (cached) {
            result[key] = cached
            continue
        }
        const bits = emptyMask(),
            image = await baseImage(memory.asset.storageKey)
        if (ambient.manualFog) merge(bits, unpack(row.manual))
        if (ambient.persistent) merge(bits, unpack(row.automatic))
        const tile = darken(image, bits, x, y)
        if (scale > 1)
            tile.resize(Math.ceil(Math.min(256, image.info.width - x) / scale), Math.ceil(Math.min(256, image.info.height - y) / scale), {
                fit: "fill",
                kernel: "nearest",
            })
        result[key] = (await tile.webp({ lossless: true, effort: 0 }).toBuffer()).toString("base64")
        if (encoded.size >= 128) encoded.delete(encoded.keys().next().value!)
        encoded.set(cacheKey, result[key])
    }
    return result
}
