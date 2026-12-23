import { it, expect, vi } from "vitest"
import { Doc, applyUpdate } from "yjs"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { maskRaw } from "@/features/campaigns/vision/raster"
import { daylight } from "@/features/campaigns/vision/schema"
import { encodeDrawings } from "@/features/campaigns/server/realtime/vision-drawings"
import { corridor } from "./barrier-fixture"
vi.mock("@/features/campaigns/server/token-access", () => ({}))
vi.mock("@/features/campaigns/server/barrier-scenes", () => ({}))
const hero = newToken({ kind: "character", characterId: "1", name: "Lia" }, "1", 1, { x: 35, y: 35 }, 1)
const view = (open: boolean) =>
    projectScene(
        [hero],
        (t) => ({
            view: { ...t, color: "#ffffff", canMove: true, canFrame: true },
            key: undefined,
            missing: false,
            public: true,
            asset: undefined,
            responsible: "a",
        }),
        { ...corridor(open), ambient: daylight },
        initialGrid,
    )("a")
it("zera luz e alfa atrás da porta e libera só após a abertura", () => {
    for (const open of [false, true, false]) {
        const { data } = maskRaw(view(open), [0, 0, 200, 100])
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
