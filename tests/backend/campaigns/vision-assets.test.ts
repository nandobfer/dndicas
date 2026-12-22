import { it, expect, vi } from "vitest"
import sharp from "sharp"
import { Doc, applyUpdate } from "yjs"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { crop, encodePreview, protectedImage, rasterPreview, tileCache, tileKey } from "@/features/campaigns/server/vision-assets"
import { visionPool } from "@/features/campaigns/server/vision-pool"
import { previewStep } from "@/features/campaigns/server/vision-raster"
import { sample } from "@/features/campaigns/vision/geometry"
import { daylight } from "@/features/campaigns/vision/schema"
import { encodeDrawings } from "@/features/campaigns/server/realtime/vision-drawings"
import { corridor } from "./barrier-fixture"
const asset = vi.hoisted(() => vi.fn())
vi.mock("@/features/campaigns/server/maps", () => ({ snapshot: async () => ({ asset: { storageKey: "k" } }) }))
vi.mock("@/features/campaigns/server/map-assets", () => ({ readAsset: asset }))
vi.mock("@/features/campaigns/server/token-access", () => ({}))
vi.mock("@/features/campaigns/server/barrier-scenes", () => ({}))
const hero = newToken({ kind: "character", characterId: "1", name: "Lia" }, "1", 1, { x: 35, y: 35 }, 1)
const view = (open: boolean, torch = false) =>
    projectScene(
        [
            torch
                ? { ...hero, light: { enabled: true, bright: 0.5, dim: 0.5, color: "#ffffff", angle: 360, direction: 0, intensity: 1 } }
                : hero,
        ],
        (t) => ({
            view: { ...t, color: "#ffffff", canMove: true, canFrame: true },
            key: undefined,
            missing: false,
            public: true,
            asset: undefined,
            responsible: "a",
        }),
        { ...corridor(open), ambient: torch ? { ...daylight, level: "dark" } : daylight },
        initialGrid,
    )("a")
it("mantém a chave local ao mudar uma porta fora dos raios do fragmento", () => {
    expect(tileKey(view(true), 0, 0, 64)).toBe(tileKey(view(false), 0, 0, 64))
    expect(tileKey(view(true), 128, 0, 64)).not.toBe(tileKey(view(false), 128, 0, 64))
})
/** Prévia pronta para envio. */
const previewTiles = async (...args: Parameters<typeof rasterPreview>) => encodePreview(args[0], await rasterPreview(...args))
const white = () =>
    sharp({ create: { width: 200, height: 100, channels: 3, background: "#ffffff" } })
        .raw()
        .toBuffer({ resolveWithObject: true })
/** Alfa da prévia no ponto do mapa; fora do retângulo enviado vale o recorte confirmado (`undefined`). */
async function reader(part: { r: number[]; d: string } | undefined, step = 2) {
    if (!part) return () => undefined
    const [x, y, w, h] = part.r
    const raw = part.d ? await sharp(Buffer.from(part.d, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true }) : undefined
    return (px: number, py = 35) => {
        if (px < x || px >= x + w || py < y || py >= y + h) return undefined
        if (!raw) return 0
        return raw.data[(Math.floor((py - y) / step) * raw.info.width + Math.floor((px - x) / step)) * 4 + 3]
    }
}
it("substitui a tocha no recorte confirmado sem revelar o terreno novo", async () => {
    const image = await white()
    const v = view(true, true)
    const lights = v.preview([{ id: hero.id, position: { x: 75, y: 35 } }])!
    const changes = await previewTiles(image, v, lights, ["0:0"])
    const alpha = await reader(changes["0:0"])
    expect(alpha(20)).toBe(0)
    expect(alpha(75)).toBe(255)
    expect(alpha(90) ?? 0).toBe(0)
    expect(v.sees({ x: 20, y: 35 })).toBe(true)
    expect(v.sees({ x: 90, y: 35 })).toBe(false)
})
it("a tocha controlada sai do círculo inicial sem reacender a origem nem revelar pixels novos", async () => {
    const image = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#ffffff" } })
        .raw()
        .toBuffer({ resolveWithObject: true })
    const v = view(true, true)
    const move = { id: hero.id, position: { x: 95, y: 35 } }
    expect(v.sees(move.position)).toBe(false)
    expect(v.preview([{ ...move, sender: "b" }])).toBeUndefined()
    const lights = v.preview([{ ...move, sender: "a" }])!
    expect(lights[0].origin).toEqual(move.position)
    const changes = await previewTiles(image, v, lights, ["0:0"])
    const alpha = await reader(changes["0:0"])
    expect([alpha(35), alpha(75), alpha(95) ?? 0]).toEqual([0, 255, 0])
})
it("a prévia reduzida limita-se aos pontos alterados e nunca abre ponto fora do recorte confirmado", async () => {
    const image = await white()
    const v = view(true, true)
    const confirmed = crop(image, v).data
    for (const x of [45, 75, 110, 150]) {
        const changes = await previewTiles(image, v, v.preview([{ id: hero.id, position: { x, y: 35 }, sender: "a" }])!, ["0:0"])
        const part = changes["0:0"]
        expect(part).toBeDefined()
        const [rx, ry, w, h] = part.r
        if (!part.d) continue
        const raw = await sharp(Buffer.from(part.d, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        expect([raw.info.width, raw.info.height]).toEqual([Math.ceil(w / 2), Math.ceil(h / 2)])
        for (let j = 0; j < raw.info.height; j++)
            for (let i = 0; i < raw.info.width; i++) {
                if (!raw.data[(j * raw.info.width + i) * 4 + 3]) continue
                const px = rx + sample(i, 2, w),
                    py = ry + sample(j, 2, h)
                expect(confirmed[(py * 200 + px) * 4 + 3]).toBe(255)
            }
        // A região é a caixa dos pontos alterados, menor que o bloco inteiro.
        expect(w * h).toBeLessThan(200 * 100)
    }
})
it("não envia bloco sem mudança e escolhe a grade pela área", async () => {
    const image = await white()
    const v = view(true, true)
    expect(await previewTiles(image, v, v.lights, ["0:0"])).toEqual({})
    expect(await previewTiles(image, v, v.preview([{ id: hero.id, position: { x: 35, y: 35 } }])!, ["0:0"])).toEqual({})
    expect(previewStep(256 * 256)).toBe(2)
    expect(previewStep(256 * 256 * 5)).toBe(4)
})
it("compara composições na mesma área sem confundir a grade com o efeito da luz", async () => {
    const image = await white()
    const v = view(true, true)
    const torch = v.preview([{ id: hero.id, position: { x: 45, y: 35 }, sender: "a" }])!
    // Longe dos pontos confirmados, a segunda luz só aumenta a área do recorte.
    const far = [...torch, { ...torch[0], origin: { x: 165, y: 38 } }]
    const near = [...torch, { ...torch[0], origin: { x: 20, y: 35 } }]
    const cut = (lights: typeof torch, frame: (typeof torch)[]) => rasterPreview(image, v, lights, ["0:0"], undefined, frame)
    const alone = await cut(torch, [torch, far])
    expect(alone.parts["0:0"]).toBeDefined()
    expect((await cut(far, [torch, far])).signature).toBe(alone.signature)
    expect((await cut(near, [torch, near])).signature).not.toBe((await cut(torch, [torch, near])).signature)
})
it("reaproveita o recorte pronto só com luzes, área e grade iguais", async () => {
    const image = await white()
    const v = view(true, true)
    const torch = v.preview([{ id: hero.id, position: { x: 45, y: 35 }, sender: "a" }])!
    // Mesma origem e raio menor: a caixa da segunda luz cabe na da tocha.
    const inside = [...torch, { ...torch[0], radius: torch[0].radius / 2 }]
    const far = [...torch, { ...torch[0], origin: { x: 165, y: 38 } }]
    const run = vi.spyOn(visionPool(), "run")
    try {
        const cut = (lights: typeof torch, frame?: (typeof torch)[], known?: Awaited<ReturnType<typeof rasterPreview>>[]) =>
            rasterPreview(image, v, lights, ["0:0"], undefined, frame, known)
        const compared = await cut(torch, [torch, inside])
        expect(await cut(torch, undefined, [compared])).toBe(compared)
        expect(run).toHaveBeenCalledOnce()
        expect(await cut(inside, undefined, [compared])).not.toBe(compared)
        const wider = await cut(torch, [torch, far])
        const own = await cut(torch, undefined, [wider])
        expect(own).not.toBe(wider)
        expect(own.parts).toEqual(compared.parts)
        // Comparar não comprime: só a prévia escolhida passa pelo WebP.
        expect(run.mock.calls.map(([task]) => task.kind)).not.toContain("encode")
        await encodePreview(image, own)
        expect(run.mock.calls.filter(([task]) => task.kind === "encode")).toHaveLength(1)
    } finally {
        run.mockRestore()
    }
})
it("a reconstrução entrega os blocos em qualidade total, iguais ao recorte da perspectiva", async () => {
    const png = await sharp({ create: { width: 300, height: 100, channels: 3, background: "#a05030" } })
        .png()
        .toBuffer()
    asset.mockResolvedValue(new Response(png).body!)
    const image = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const v = view(true)
    const metrics = { rasterMs: 0, encodeMs: 0, queueMs: 0, tiles: 0, rendered: 0, cached: 0, pixels: 0, step: 1, mode: "worker" as const }
    const cache = tileCache("c")
    const tiles = await cache(v, { mapId: "m", mapVersionId: "v" }, metrics)
    expect(Object.keys(tiles).sort()).toEqual(["0:0", "256:0"])
    for (const [key, data] of Object.entries(tiles)) {
        const [x] = key.split(":").map(Number),
            w = Math.min(256, 300 - x)
        const raw = await sharp(Buffer.from(data, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        expect([raw.info.width, raw.info.height]).toEqual([w, 100])
        const expected = crop(image, v, x, 0, w, 100).data
        for (let i = 3; i < expected.length; i += 4) expect(raw.data[i]).toBe(expected[i])
    }
    expect(metrics).toMatchObject({ rendered: 2, cached: 0, mode: "process" })
    expect(await cache(view(false), { mapId: "m", mapVersionId: "v" })).toBeDefined()
    cache.dispose()
})
it("zera RGB e alfa atrás da porta e libera só após a abertura", async () => {
    const image = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#ff0000" } })
        .raw()
        .toBuffer({ resolveWithObject: true })
    for (const open of [false, true, false]) {
        const data = await sharp(await protectedImage(image, view(open)))
            .raw()
            .toBuffer()
        const at = (x: number) => [...data.subarray((35 * 200 + x) * 4, (35 * 200 + x + 1) * 4)]
        expect(at(35)).toEqual([255, 0, 0, 255])
        expect(at(165)).toEqual(open ? [255, 0, 0, 255] : [0, 0, 0, 0])
    }
})
it("recria documentos independentes sem histórico nem identificador do desenho revogado", () => {
    const drawing = {
        id: "SEGREDO-PORTA",
        author: "b",
        revision: 1,
        shape: newShape("line", [
            { x: 160, y: 35 },
            { x: 170, y: 35 },
        ])!,
    }
    for (const open of [true, false]) {
        const doc = new Doc(),
            bytes = Buffer.from(encodeDrawings([drawing], view(open)), "base64")
        applyUpdate(doc, bytes)
        expect(bytes.includes(drawing.id)).toBe(open)
        expect(doc.getMap("drawings").has(drawing.id)).toBe(open)
        doc.destroy()
    }
})
