import { expect, it, vi } from "vitest"
import sharp from "sharp"
import { decodeToken } from "@/features/campaigns/server/token-assets"
vi.mock("@/lib/db", () => ({}))
vi.mock("@/lib/storage/s3", () => ({}))
vi.mock("@/features/auth/server/actor", () => ({}))
const read = (bytes: Buffer, type = "image/gif") =>
    decodeToken(new Request("http://localhost/", { method: "POST", body: new Uint8Array(bytes), headers: { "content-type": type } }))
it("preserva GIF e rejeita MIME, assinatura, dimensões e tamanho impróprios", async () => {
    const gif = await sharp(Buffer.alloc(60, 60), { raw: { width: 5, height: 4, channels: 3, pageHeight: 2 } })
        .gif()
        .toBuffer()
    expect((await read(gif)).bytes).toEqual(gif)
    await expect(read(gif, "image/png")).rejects.toMatchObject({ status: 415 })
    await expect(read(Buffer.from("GIF89a"))).rejects.toMatchObject({ status: 415 })
    await expect(read(Buffer.alloc(10485761))).rejects.toMatchObject({ status: 413 })
    await expect(
        read(
            await sharp({ create: { width: 4097, height: 1, channels: 3, background: "red" } })
                .gif()
                .toBuffer(),
        ),
    ).rejects.toMatchObject({ status: 413 })
})
