import { beforeEach, describe, expect, it, vi } from "vitest"
import { projectBarriers, withReach } from "@/features/campaigns/server/barrier-scenes"
import { canReachDoor } from "@/features/campaigns/barriers/doors"
import * as geometry from "@/features/campaigns/barriers/geometry"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { corridor } from "./barrier-fixture"
vi.mock("@/features/campaigns/barriers/geometry", async (importOriginal) => {
    const original: typeof geometry = await importOriginal()
    return { ...original, resolveBlockingSegments: vi.fn(original.resolveBlockingSegments) }
})
const blocking = vi.mocked(geometry.resolveBlockingSegments)
beforeEach(() => {
    blocking.mockClear()
})

function scene(enabled: boolean) {
    const g = corridor(),
        secret = corridor(false, true).doors[0]
    g.doors.push({ ...secret, id: crypto.randomUUID(), wall: g.walls[0].id, start: 0.7, end: 0.9 })
    g.enabled = enabled
    return { g, common: g.doors[0].id, secret: g.doors[1].id }
}

describe("alcance das portas no quadro do jogador (DND-119)", () => {
    const hex = (n: number) => n.toString(16).padStart(24, "0")
    const token = (n: number, x: number, y = 35): View => ({
        ...newToken({ kind: "character", characterId: hex(50 + n), name: `H${n}` }, hex(n), 1, { x, y }, 1),
        canMove: true,
        canFrame: false,
        color: "#fff",
    })
    function many(doors: number) {
        const g = corridor()
        g.doors = Array.from({ length: doors }, (_, i) => ({
            ...g.doors[0],
            id: crypto.randomUUID(),
            start: i / doors,
            end: (i + 0.5) / doors,
        }))
        return g
    }
    it("não monta os segmentos bloqueadores quando todos os tokens estão longe", () => {
        const g = many(50),
            items = Array.from({ length: 20 }, (_, i) => token(i + 1, -2000 - i * 70))
        const doors = withReach(projectBarriers(g, "s", false).doors, g, items, 70)
        expect(doors.every((d) => d.reach!.length === 0)).toBe(true)
        expect(blocking).not.toHaveBeenCalled()
    })
    it("monta os segmentos no máximo uma vez por porta e concorda com o operate", () => {
        const g = many(4),
            items = Array.from({ length: 10 }, (_, i) => token(i + 1, 35, -60 + i * 20))
        const doors = withReach(projectBarriers(g, "s", false).doors, g, items, 70)
        expect(blocking.mock.calls.length).toBeGreaterThan(0)
        expect(blocking.mock.calls.length).toBeLessThanOrEqual(g.doors.length)
        for (const [i, d] of doors.entries())
            expect(d.reach).toEqual(items.filter((t) => canReachDoor(t, g, g.doors[i], 70)).map((t) => t.id))
        expect(doors.some((d) => d.reach!.length)).toBe(true)
    })
})

describe("projeção de portas por papel (DND-119)", () => {
    it.each([true, false])("o mestre vê todas as portas, inclusive a secreta, com a opção %s", (enabled) => {
        const { g, common, secret } = scene(enabled)
        const view = projectBarriers(g, "s", true)
        expect(view.doors.map((d) => d.id)).toEqual([common, secret])
        expect(view.graph).toBe(g)
        expect(view.enabled).toBe(enabled)
    })
    it("o jogador vê só as portas não secretas com a opção marcada", () => {
        const { g, common, secret } = scene(true)
        const view = projectBarriers(g, "s", false)
        expect(view.doors.map((d) => d.id)).toEqual([common])
        expect(view.graph).toBeUndefined()
        expect(JSON.stringify(view)).not.toContain(secret)
    })
    it("o jogador não recebe nenhuma porta com a opção desmarcada", () => {
        const { g, common, secret } = scene(false)
        const view = projectBarriers(g, "s", false)
        expect(view).toEqual({ stamp: "s", enabled: false, doors: [] })
        const text = JSON.stringify(view)
        expect(text).not.toContain(common)
        expect(text).not.toContain(secret)
    })
})
