import { it, expect, vi } from "vitest"
import sharp from "sharp"
import { Doc, applyUpdate } from "yjs"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { protectedImage, previewTiles, tileKey } from "@/features/campaigns/server/vision-assets"
import { daylight } from "@/features/campaigns/vision/schema"
import { encodeDrawings } from "@/features/campaigns/server/realtime/vision-drawings"
import { corridor } from "./barrier-fixture"
vi.mock("@/features/campaigns/server/maps", () => ({}))
vi.mock("@/features/campaigns/server/map-assets", () => ({}))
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
it("substitui a tocha no recorte confirmado sem revelar o terreno novo", async () => {
    const image = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#ffffff" } })
        .raw()
        .toBuffer({ resolveWithObject: true })
    const v = view(true, true)
    const lights = v.preview([{ id: hero.id, position: { x: 75, y: 35 } }])!
    const changes = await previewTiles(image, v, lights, ["0:0"])
    const raw = await sharp(Buffer.from(changes["0:0"], "base64")).ensureAlpha().raw().toBuffer()
    const alpha = (x: number) => raw[(35 * 200 + x) * 4 + 3]
    expect(alpha(20)).toBe(0)
    expect(alpha(75)).toBe(255)
    expect(alpha(90)).toBe(0)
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
    const raw = await sharp(Buffer.from(changes["0:0"], "base64")).ensureAlpha().raw().toBuffer()
    const alpha = (x: number) => raw[(35 * 200 + x) * 4 + 3]
    expect([alpha(35), alpha(75), alpha(95)]).toEqual([0, 255, 0])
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
