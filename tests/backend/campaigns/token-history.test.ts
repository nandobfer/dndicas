import { it, expect } from "vitest"
import { newToken } from "@/features/campaigns/tokens/schema"
import { reverse } from "@/features/campaigns/server/token-history"
import { prepared } from "@/features/campaigns/server/token-scenes"
const before = newToken({ kind: "pseudo", name: "A" }, "a", 1, { x: 0, y: 0 }, 1),
    after = { ...before, position: { x: 1, y: 1 }, revision: 2 },
    change = { before, after, id: "a" }
it("preserva nome alterado por terceiro e rejeita disputa na posição", () => {
    const map = new Map([["a", { ...after, name: "B" }]])
    const undo = reverse([change], true, map)[0]
    expect(undo.after).toMatchObject({ name: "B", position: before.position })
    expect(reverse([change], false, new Map([["a", undo.after!]]))[0].after?.position).toEqual(after.position)
    expect(() => reverse([change], true, new Map([["a", before]]))).toThrow()
})
it("publicação combina campos disjuntos e detecta conflito com exclusão", () => {
    const row = { campaignId: "1", sceneId: "2", id: "a", live: after, base: before, draft: { ...before, name: "novo" } }
    expect(prepared(row)).toMatchObject({ conflict: false, value: { position: after.position, name: "novo" } })
    expect(prepared({ ...row, draft: null }).conflict).toBe(true)
})
