import { it, expect, vi } from "vitest"
import sharp from "sharp"
import { Doc, applyUpdate } from "yjs"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { mask, tileCache, tileKey } from "@/features/campaigns/server/vision-assets"
import { daylight } from "@/features/campaigns/vision/schema"
import { encodeDrawings } from "@/features/campaigns/server/realtime/vision-drawings"
import { corridor } from "./barrier-fixture"
vi.mock("@/features/campaigns/server/maps", () => ({ snapshot: async () => ({ asset: { storageKey: "k", width: 300, height: 100 } }) }))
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
it("a reconstrução entrega o contorno exato da perspectiva e a luz com erro médio menor que 1 nível", async () => {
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
        const { data: exact } = mask(v, x, 0, w, 100)
        // A luz viaja com perda; o que se vê, não.
        let error = 0
        for (let i = 0; i < exact.length; i++) {
            if (i % 4 === 3) expect(raw.data[i]).toBe(exact[i])
            else if (exact[i - (i % 4) + 3]) error += Math.abs(raw.data[i] - exact[i])
        }
        expect(error / exact.length).toBeLessThan(1)
    }
    expect(metrics).toMatchObject({ rendered: 2, cached: 0, mode: "process" })
    expect(await cache(view(false), { mapId: "m", mapVersionId: "v" })).toBeDefined()
    cache.dispose()
})
it("zera luz e alfa atrás da porta e libera só após a abertura", () => {
    for (const open of [false, true, false]) {
        const { data } = mask(view(open), 0, 0, 200, 100)
        const at = (x: number) => [...data.subarray((35 * 200 + x) * 4, (35 * 200 + x + 1) * 4)]
        expect(at(35)).toEqual([255, 255, 255, 255])
        expect(at(165)).toEqual(open ? [255, 255, 255, 255] : [0, 0, 0, 0])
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
