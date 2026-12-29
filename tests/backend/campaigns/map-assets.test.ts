import { it, expect, vi } from "vitest"
import sharp from "sharp"
import { crc32, deflateSync } from "node:zlib"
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
/** PNG só com o cabeçalho: o tamanho é recusado pelos metadados, sem alocar a imagem. */
function header(width: number, height: number) {
    const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type), data]),
            size = Buffer.alloc(4),
            crc = Buffer.alloc(4)
        size.writeUInt32BE(data.length)
        crc.writeUInt32BE(crc32(body))
        return Buffer.concat([size, body, crc])
    }
    const head = Buffer.alloc(13)
    head.writeUInt32BE(width, 0)
    head.writeUInt32BE(height, 4)
    head.set([8, 2], 8)
    return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc(1))), chunk("IEND", Buffer.alloc(0))])
}
it.each([
    [8193, 1],
    [8192, 4000],
])("recusa resolução %i × %i", async (width, height) => {
    await expect(decodeMap(request(header(width, height), "image/png"))).rejects.toMatchObject({ status: 413 })
})
it("gira pela orientação EXIF uma vez só, com a miniatura na mesma proporção do mapa", async () => {
    // Metade esquerda vermelha e direita azul; a orientação 6 manda girar 90° no sentido horário: o vermelho vai para cima.
    const half = (background: string) => sharp({ create: { width: 40, height: 40, channels: 3, background } }).png().toBuffer()
    const original = await sharp({ create: { width: 80, height: 40, channels: 3, background: "white" } })
        .composite([{ input: await half("red"), left: 0, top: 0 }, { input: await half("blue"), left: 40, top: 0 }])
        .jpeg()
        .withMetadata({ orientation: 6 })
        .toBuffer()
    const data = await decodeMap(request(original, "image/jpeg"))
    expect(data.info).toMatchObject({ width: 40, height: 80 })
    const { data: pixels, info } = await sharp(data.thumbnail).raw().toBuffer({ resolveWithObject: true })
    expect(info.width / info.height).toBe(0.5)
    const at = (y: number) => pixels[(y * info.width + 5) * info.channels]
    expect(at(5)).toBeGreaterThan(200)
    expect(at(info.height - 5)).toBeLessThan(60)
})
