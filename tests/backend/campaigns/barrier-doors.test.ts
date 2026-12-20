import { it, expect } from "vitest"
import { canReachDoor } from "@/features/campaigns/barriers/doors"
import { newToken } from "@/features/campaigns/tokens/schema"
import { corridor } from "./barrier-fixture"
it("mede a partir da borda e recusa interação através de outra parede", () => {
    const g = corridor(),
        d = g.doors[0],
        t = newToken({ kind: "npc", npcId: "a", name: "Pet" }, "p", 1, { x: 0, y: 35 }, 1)
    expect(canReachDoor(t, g, d, 70)).toBe(true)
    expect(canReachDoor({ ...t, position: { x: -1, y: 35 } }, g, d, 70)).toBe(false)
    expect(canReachDoor(t, { ...g, enabled: false }, d, 70)).toBe(false)
    expect(canReachDoor(t, g, { ...d, secret: true }, 70)).toBe(false)
    expect(canReachDoor(t, g, { ...d, locked: true }, 70)).toBe(false)
    const other = corridor()
    g.vertices.push(...other.vertices.map((v) => ({ ...v, x: 50 })))
    g.walls.push(...other.walls)
    expect(canReachDoor(t, g, d, 70)).toBe(false)
})
