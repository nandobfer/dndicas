import { expect } from "vitest"
import type { EngineCore, Lamp, LightRect, Watcher } from "@/features/vtt-engine/contracts"
import data from "../../fixtures/vtt-engine/sight.json"
import { segment } from "./light-vectors"

type Case = { name: string; walls: [number, number, number, number][]; watchers: Watcher[]; lamps: Lamp[]; rect: LightRect; step: number; rows: string[]; mix: number[] }
export const sights = data as unknown as Case[]

/** Confere uma implementação contra a referência congelada, sem folga. */
export function checkSight(core: EngineCore) {
    for (const { name, walls, watchers, lamps, rect, step, rows, mix } of sights) {
        const { mask, channels, width, height } = core.sight.prepare(walls.map(segment)).area(watchers, lamps, rect, step)
        expect(Array.from({ length: height }, (_, y) => mask.subarray(y * width, (y + 1) * width).join("")), name).toEqual(rows)
        expect(Array.from(channels).filter((_, i) => Math.floor(i / 5) % 7 === 0), name).toEqual(mix)
        expect(mask.every((value, i) => value || !channels.subarray(i * 5, i * 5 + 5).some(Boolean)), name).toBe(true)
    }
}
