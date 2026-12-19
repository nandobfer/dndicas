import { expect, it } from "vitest"
import { emptyFight, step } from "@/features/campaigns/combat/rules"
import type { Command } from "@/features/campaigns/combat/schema"
it("ordena empates por Destreza, tipo e entrada e preserva a vez na ordem manual", () => {
    const f = emptyFight(),
        dex = new Map([
            ["npc:a", 12],
            ["npc:b", 12],
            ["character:c", 12],
            ["npc:pet", 18],
        ])
    const run = (c: Command) => step(f, c, dex, "teste")
    run({ action: "create" })
    for (const key of dex.keys()) {
        run({ action: "add", key })
        expect(run({ action: "add", key })).toBe(false)
        run({ action: "initiative", key, total: -1 })
    }
    expect(f.slots.map((r) => r.key)).toEqual(["npc:pet", "character:c", "npc:a", "npc:b"])
    run({ action: "start" })
    expect(run({ action: "previous" })).toBe(false)
    run({ action: "move", key: "npc:pet", index: 3 })
    expect(f.active).toBe("npc:pet")
    run({ action: "initiative", key: "npc:pet", total: 0 })
    run({ action: "next" })
    expect(f.round).toBe(2)
    run({ action: "previous" })
    expect(f.active).toBe("npc:pet")
    expect(f.round).toBe(1)
    run({ action: "remove", key: "npc:pet" })
    expect(f.active).toBe("character:c")
    expect(f.round).toBe(2)
    for (const key of ["character:c", "npc:b", "npc:a"]) run({ action: "remove", key })
    expect(f).toMatchObject({ status: "preparing", active: null, round: 0, slots: [] })
})
