import { expect } from "vitest"
import type { EngineCore, Lamp, LightRect, LightTone } from "@/features/vtt-engine/contracts"
import data from "../../fixtures/vtt-engine/light.json"

type Quad = [number, number, number, number]
type Case = { name: string; walls: Quad[]; lamps: Lamp[]; tone: LightTone; rect: LightRect; step: number; rows: string[]; mix: { step: number; values: number[] } }
export const lights = data as unknown as Case[]
export const segment = ([ax, ay, bx, by]: Quad) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } })

/** Confere uma implementação contra a referência congelada, sem folga: cada canal de cada ponto. */
export function checkLight(core: EngineCore) {
    for (const { name, walls, lamps, tone, rect, step, rows, mix } of lights) {
        const field = core.light.prepare(walls.map(segment)),
            { data, width, height } = field.master(lamps, tone, rect, step)
        const found = Array.from({ length: height }, (_, y) =>
            Array.from(data.subarray(y * width * 4, (y + 1) * width * 4))
                .flatMap((value, i) => (i % 4 === 3 ? [] : [value.toString(16).padStart(2, "0")]))
                .join(""),
        )
        expect(found, name).toEqual(rows)
        expect(data.every((value, i) => i % 4 !== 3 || value === 255), name).toBe(true)
        expect(Array.from(field.channels(lamps, rect, mix.step)), name).toEqual(mix.values)
    }
}
