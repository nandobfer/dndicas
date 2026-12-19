import { expect, it } from "vitest"
import { reverseDrawing } from "@/features/campaigns/server/table-history"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { group } from "@/features/campaigns/table/editor/schema"
const before = { id: "a", author: "m", revision: 1, shape: newShape("note", [{ x: 1, y: 5 }], {}, "texto")! }
const after = { ...before, revision: 2, shape: { ...before.shape, text: "novo" } }
const change = { id: "a", before, after }
it("preserva a cor de terceiro e bloqueia edições incompatíveis ou remoção", () => {
    const current = { ...after, revision: 3, shape: { ...after.shape, color: "#123456" } }
    expect(reverseDrawing(change, true, current).after?.shape).toMatchObject({ text: "texto", color: "#123456" })
    expect(() => reverseDrawing(change, true, { ...current, shape: { ...current.shape, text: "terceiro" } })).toThrow()
    expect(() => reverseDrawing(change, true, null)).toThrow()
    expect(() => reverseDrawing(change, true, { ...current, author: "x" })).toThrow()
})
it("recusa alvos duplicados e grupos acima do limite", () => {
    const targets = Array.from({ length: 101 }, (_, i) => ({ id: String(i).padStart(24, "0"), type: "token", revision: 1 }))
    for (const refs of [targets, [targets[0], targets[0]], []])
        expect(group.safeParse({ action: "delete", targets: refs }).success).toBe(false)
    expect(group.safeParse({ action: "duplicate", targets: targets.slice(1) }).success).toBe(true)
})
