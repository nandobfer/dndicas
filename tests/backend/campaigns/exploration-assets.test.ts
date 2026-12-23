import { expect, it, vi } from "vitest"
import sharp from "sharp"
import { memoryMask } from "@/features/campaigns/server/exploration-assets"
import { emptyMask, mark } from "@/features/campaigns/exploration/mask"
vi.mock("@/features/campaigns/server/maps", () => ({}))
it("envia só os pontos lembrados, sem cor do mapa, também na versão reduzida", async () => {
    const bits = emptyMask()
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) mark(bits, y * 256 + x)
    const data = await sharp(await memoryMask(bits, 8, 8).resize(4, 4, { kernel: "nearest" }).webp({ lossless: true }).toBuffer())
        .raw()
        .toBuffer()
    expect([...data.subarray(0, 8)]).toEqual([0, 0, 0, 255, 0, 0, 0, 255])
    expect([...data.subarray(8, 16)]).toEqual(Array(8).fill(0))
})
