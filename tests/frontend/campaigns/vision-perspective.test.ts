/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { Doc, encodeStateAsUpdate } from "yjs"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import type { Campaign } from "@/features/campaigns/types"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
vi.mock("@/lib/api", () => ({ api: {} }))
it("remove pixels, ocupantes e desenhos na mesma geração e rejeita o lote revogado", () => {
    const client = new QueryClient()
    const session = new TableSession({ id: "c", me: { userId: "m", role: "owner" } } as Campaign, "scene", 1, client, vi.fn())
    const receive = (m: object) => session.receive(m as Parameters<TableSession["receive"]>[0])
    const batch = (open: boolean) => {
        const doc = new Doc()
        if (open) doc.getMap("drawings").set("a", { id: "privado" })
        const document = Buffer.from(encodeStateAsUpdate(doc)).toString("base64")
        doc.destroy()
        const token = newToken({ kind: "character", characterId: "a", name: "Lia" }, "privado", 1, { x: 10, y: 10 }, 1)
        const board: Board = {
            version: 1,
            revision: 1,
            conflicts: [],
            items: open ? [{ ...token, color: "#fff", canMove: false, canFrame: false }] : [],
            vision: { shared: open, empty: !open, tiles: open ? { "0:0": "privado".repeat(3000) } : {} },
        }
        return fragments(
            {
                board,
                revision: 1,
                order: open ? ["privado"] : [],
                revoked: open ? [] : ["privado"],
                document,
                removed: open ? [] : ["0:0"],
            },
            open ? 1 : 2,
        )
    }
    const prepare = vi.spyOn(session.terrain, "prepare").mockImplementation((_tiles, publish) => publish())
    const old = batch(true)
    receive(old[0])
    expect(session.switching).toBe(true)
    expect(client.getQueryData(session.key)).toBeUndefined()
    old.slice(1).forEach(receive)
    const state = () => JSON.stringify([client.getQueryData(session.key), client.getQueryData(session.drawingKey)])
    expect(state()).toContain("privado")
    const next = old.map((m) => ({ ...m, generation: 2 }))
    receive(next[0])
    expect(session.switching).toBe(false)
    next.slice(1).forEach(receive)
    expect(prepare).toHaveBeenCalledTimes(2)
    batch(false).forEach((m) => receive({ ...m, generation: 3 }))
    old.forEach(receive)
    expect(state()).not.toContain("privado")
    expect(session.switching).toBe(false)
    session.disconnect()
    client.clear()
})
