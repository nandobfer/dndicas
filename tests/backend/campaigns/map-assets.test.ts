import { it, expect, vi } from "vitest"
import sharp from "sharp"
import { decodeMap } from "@/features/campaigns/server/map-assets"
vi.mock("@/lib/storage/s3", () => ({}))
function request(bytes: Buffer, type: string) {
    return new Request("http://localhost/", { method: "POST", body: new Uint8Array(bytes), headers: { "content-type": type } })
}
it.each(["jpeg", "png", "webp"] as const)("preserva o original e limita a miniatura em %s", async (format) => {
    const original = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "red" } })
        [format]()
        .toBuffer()
    const data = await decodeMap(request(original, `image/${format}`))
    expect(data.bytes.equals(original)).toBe(true)
    expect(await sharp(data.thumbnail).metadata()).toMatchObject({ format: "webp", width: 512, height: 256 })
})
it("recusa WebP com mais de um quadro", async () => {
    const bytes = await sharp(Buffer.concat([Buffer.alloc(768, 255), Buffer.alloc(768)]), {
        raw: { width: 16, height: 32, pageHeight: 16, channels: 3 },
    })
        .webp({ delay: [200, 200] })
        .toBuffer()
    await expect(decodeMap(request(bytes, "image/webp"))).rejects.toMatchObject({ status: 415 })
})
it.each([
    [8193, 1],
    [8192, 4000],
])("recusa resolução %i × %i", async (width, height) => {
    const bytes = await sharp({ create: { width, height, channels: 3, background: "white" } })
        .png({ compressionLevel: 1 })
        .toBuffer()
    await expect(decodeMap(request(bytes, "image/png"))).rejects.toMatchObject({ status: 413 })
})
