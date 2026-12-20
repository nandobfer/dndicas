import { expect, it, vi } from "vitest"
import sharp from "sharp"
import { darken } from "@/features/campaigns/server/exploration-assets"
import { emptyMask, mark } from "@/features/campaigns/exploration/mask"
vi.mock("@/features/campaigns/server/maps", () => ({}))
it("sanitiza RGB e alfa antes de reduzir e codificar o terreno lembrado", async () => {
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ff0011" } })
        .raw()
        .toBuffer({ resolveWithObject: true })
    const bits = emptyMask()
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) mark(bits, y * 256 + x)
    const data = await sharp(await darken(image, bits, 0, 0).resize(4, 4, { kernel: "nearest" }).webp({ lossless: true }).toBuffer())
        .raw()
        .toBuffer()
    expect([...data.subarray(8, 16)]).toEqual(Array(8).fill(0))
    expect(data[3]).toBe(255)
    expect(data[0]).toBeLessThan(80)
    expect(data[0]).toBeGreaterThan(10)
})
