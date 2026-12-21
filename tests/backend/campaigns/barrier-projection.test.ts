import { describe, expect, it } from "vitest"
import { projectBarriers } from "@/features/campaigns/server/barrier-scenes"
import { corridor } from "./barrier-fixture"

function scene(enabled: boolean) {
    const g = corridor(),
        secret = corridor(false, true).doors[0]
    g.doors.push({ ...secret, id: crypto.randomUUID(), wall: g.walls[0].id, start: 0.7, end: 0.9 })
    g.enabled = enabled
    return { g, common: g.doors[0].id, secret: g.doors[1].id }
}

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
