import sharp from "sharp"
import { Parts } from "../models/exploration"
import { emptyMask } from "../exploration/mask"
import type { Ambient } from "../vision/schema"
import { officialFog } from "./engine/fog"
import { unpack, type memoryFor } from "./exploration"
type Memory = Awaited<ReturnType<typeof memoryFor>>
/** Pontos lembrados de um bloco. O navegador escurece o próprio mapa nesses pontos. */
export function memoryMask(bits: Uint8Array, width: number, height: number) {
    return sharp(officialFog.alpha(bits, width, height), { raw: { width, height, channels: 4 } })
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
        let bits = emptyMask()
        const width = Math.min(256, memory.asset.width - x),
            height = Math.min(256, memory.asset.height - y)
        if (ambient.manualFog) bits = officialFog.merge(bits, unpack(row.manual)).tile
        if (ambient.persistent) bits = officialFog.merge(bits, unpack(row.automatic)).tile
        const tile = memoryMask(bits, width, height)
        if (scale > 1)
            tile.resize(Math.ceil(width / scale), Math.ceil(height / scale), {
                fit: "fill",
                kernel: "nearest",
            })
        result[key] = (await tile.webp({ lossless: true, effort: 0 }).toBuffer()).toString("base64")
        if (encoded.size >= 128) encoded.delete(encoded.keys().next().value!)
        encoded.set(cacheKey, result[key])
    }
    return result
}
