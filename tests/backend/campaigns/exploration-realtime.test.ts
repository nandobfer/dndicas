import { expect, it, vi } from "vitest"
import { discover } from "@/features/campaigns/server/exploration"
import { contains } from "@/features/campaigns/exploration/mask"
import { projectScene, visibleShape, visibleVisual } from "@/features/campaigns/server/vision-projection"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { corridor } from "./barrier-fixture"
vi.mock("@/features/campaigns/server/maps", () => ({}))
it("somente o observador vê a passagem aberta e a lembrança não autoriza a porta fechada", () => {
    const hero = newToken({ kind: "character", characterId: "1", name: "Lia" }, "1", 1, { x: 35, y: 35 }, 1)
    const project = (open: boolean) =>
        projectScene(
            [hero],
            (t) => ({
                view: { ...t, color: "#ffffff", canMove: true, canFrame: true },
                key: undefined,
                public: true,
                missing: false,
                asset: undefined,
                responsible: "a",
            }),
            corridor(open),
            initialGrid,
        )
    const memory = discover(project(true)("a"), 200, 100)
    expect(discover(project(true)("b"), 200, 100).size).toBe(0)
    const closed = project(false)("a")
    expect(closed.sees({ x: 165, y: 35 })).toBe(false)
    expect(contains(discover(closed, 200, 100).get("0:0")!, 35 * 256 + 165)).toBe(false)
    expect(contains(memory.get("0:0")!, 35 * 256 + 165)).toBe(true)
})
it("perder o observador preserva apenas terreno: adversário, luz, cursor e nota continuam privados", () => {
    const hero = newToken({ kind: "character", name: "Lia", characterId: "a" }, "hero", 1, { x: 35, y: 35 }, 1)
    const enemy = newToken({ kind: "npc", name: "MARCADOR", npcId: "n" }, "enemy", 1, { x: 165, y: 35 }, 1)
    const light = newToken({ kind: "pseudo", name: "FONTE" }, "light", 1, { x: 170, y: 35 }, 1)
    const project = (control: boolean) =>
        projectScene(
            [hero, enemy, light],
            (t) => ({
                view: { ...t, color: "#ffffff", canMove: false, canFrame: false },
                key: undefined,
                asset: undefined,
                missing: false,
                public: t.kind !== "pseudo",
                responsible: control && t.id === "hero" ? "a" : undefined,
            }),
            corridor(true),
            initialGrid,
        )("a")
    const view = project(true),
        memory = discover(view, 200, 100)
    expect(view.ids.has("enemy")).toBe(true)
    enemy.position.x += 3
    light.light = { enabled: true, intensity: 1, color: "#123456", direction: 0, angle: 360, bright: 10, dim: 10 }
    const empty = project(false)
    expect(empty.empty).toBe(true)
    expect(empty.ids.has("enemy")).toBe(false)
    expect(empty.ids.has("light")).toBe(false)
    expect(visibleShape(empty, newShape("note", [enemy.position], {}, "SEGREDO")!)).toBe(false)
    expect(visibleVisual(empty, { kind: "ping", at: enemy.position })).toBe(false)
    expect(contains(memory.get("0:0")!, 35 * 256 + 168)).toBe(true)
})
