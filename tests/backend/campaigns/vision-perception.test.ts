import { it, expect } from "vitest"
import { normal, daylight, light } from "@/features/campaigns/vision/schema"
import { presets } from "@/features/campaigns/vision/presets"
import { perception, type Source } from "@/features/campaigns/vision/perception"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
import { corridor } from "./barrier-fixture"
const hero: Source = {
    ...newToken({ kind: "character", name: "Lia", characterId: "1" }, "a", 1, { x: 35, y: 35 }, 0),
    responsible: "a",
    public: true,
}
const target = { x: 165, y: 35 },
    dark = { ...daylight, level: "dark" as const }
const torch: Source = { ...hero, public: false, kind: "pseudo", id: "private", position: target, light: presets("m").Tocha }
it("mantém o próprio token na escuridão e distingue visão no escuro, penumbra e luz plena", () => {
    const v = perception([hero], [], initialGrid, dark, "a")
    expect(v.ids.has("a")).toBe(true)
    expect(v.sees(target)).toBe(false)
    const enhanced = { ...hero, sight: { ...normal, dark: 3 } }
    expect(perception([enhanced], [], initialGrid, dark, "a").sample(target)).toEqual([0.45, 0.45, 0.45, 1])
    expect(perception([enhanced], [], initialGrid, { ...daylight, level: "dim" }, "a").sample(target)).toEqual([1, 1, 1, 0])
    expect(perception([hero], [], initialGrid, { ...daylight, level: "dim" }, "a").sample(target)?.[0]).toBeCloseTo(0.48)
})
it("luz privada não é observador e não atravessa parede", () => {
    const view = (open: boolean) => perception([hero, torch], resolveBlockingSegments(corridor(open)), initialGrid, dark, "a")
    expect(view(false).sees(hero.position)).toBe(false)
    expect(view(false).sees(target)).toBe(false)
    expect(view(true).sees(target)).toBe(true)
    expect(view(true).ids.has("private")).toBe(false)
    expect(perception([torch], [], initialGrid, daylight, "a").empty).toBe(true)
})
it("autoriza NPC por vínculo atual e compartilhamento explícito", () => {
    const npc: Source = { ...hero, kind: "npc", responsible: "b", id: "npc" }
    const source = (s: Source, shared = true) => perception([s], [], initialGrid, { ...daylight, shared }, "a").sees(target)
    expect(source(npc)).toBe(false)
    npc.sight = { ...normal, member: "b" }
    expect(source(npc, false)).toBe(false)
    expect(source(npc)).toBe(true)
    expect(source({ ...npc, responsible: undefined })).toBe(false)
    expect(source({ ...npc, public: false })).toBe(false)
    expect(source({ ...npc, sight: { ...npc.sight, shared: false } })).toBe(false)
    expect(source({ ...hero, sight: { ...normal, suspended: true } })).toBe(false)
})
it("calibra mesmo com a grade desligada e valida cor, intensidade e cone", () => {
    for (const unit of ["m", "ft"] as const) {
        const grid = { ...initialGrid, enabled: false, unit, distance: unit === "m" ? 1.5 : 5 }
        const lamp = presets(unit)["Lanterna direcionada"]
        const v = perception([hero, { ...torch, light: lamp, rotation: 90 }], [], grid, dark, "a")
        expect(v.lights[0].bright).toBe(840)
        expect(v.sees({ x: 165, y: 135 })).toBe(true)
        expect(v.sees({ x: 265, y: 35 })).toBe(false)
        for (const patch of [{ intensity: Infinity }, { color: "#ggffdd" }, { angle: 0 }, { angle: 361 }, { dim: -1 }])
            expect(light.safeParse({ ...lamp, ...patch }).success).toBe(false)
    }
})
