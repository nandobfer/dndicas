/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { QueryClient } from "@tanstack/react-query"
import type { Campaign } from "@/features/campaigns/types"
import { fragments, memoryDelta, mergeMemory } from "@/features/campaigns/vision/reconciliation"
vi.mock("@/lib/api", () => ({ api: {} }))
it("reutiliza o fragmento intacto apenas na mesma perspectiva e geração", () => {
    const before = { scope: "a", revision: 1, parts: { "0:0": 1, "256:0": 1 } }
    const next = { scope: "a", revision: 2, parts: { "0:0": 1, "256:0": 2 } }
    const delta = memoryDelta(before, next)
    expect(delta?.parts).toEqual({ "256:0": 2 })
    expect(mergeMemory(before, delta)).toEqual(next)
    const reset = { scope: "b", revision: 3, parts: {} }
    expect(mergeMemory(next, memoryDelta(next, reset))).toEqual(reset)
    expect(mergeMemory(next, undefined)).toBeUndefined()
})
it("um lote atrasado do mesmo escopo não desfaz a exploração mais nova", () => {
    const fresh = { scope: "a", revision: 5, parts: { "0:0": 5, "256:0": 4 } }
    expect(mergeMemory(fresh, { scope: "a", revision: 3, parts: { "0:0": 3 } })).toBe(fresh)
    expect(mergeMemory(fresh, { scope: "a", revision: 5, parts: {} })).toEqual(fresh)
    // Depois de ocultar ou reiniciar, o escopo é outro, e a revisão não importa.
    expect(mergeMemory(fresh, { scope: "b", revision: 1, parts: {} })).toEqual({ scope: "b", revision: 1, parts: {} })
})
it("cobre antes do primeiro fragmento e ignora a observação anterior", () => {
    const client = new QueryClient(),
        room = new TableSession({ id: "c", me: { role: "owner", userId: "u" } } as Campaign, "s", 1, client, vi.fn())
    const receive = (m: object) => room.receive(m as Parameters<TableSession["receive"]>[0])
    room.ready = true
    room.observe("a")
    room.observe("b")
    receive({ type: "cover" })
    const batch = (as: string, generation: number) =>
        fragments(
            {
                revision: 1,
                board: {
                    version: 1,
                    items: [],
                    revision: 1,
                    conflicts: [],
                    vision: { as, shared: false, empty: true, memory: { scope: as, revision: 1, parts: {} } },
                },
            },
            generation,
        ).forEach(receive)
    batch("a", 1)
    expect(room.switching).toBe(true)
    expect(client.getQueryData(room.key)).toBeUndefined()
    batch("b", 2)
    expect(room.switching).toBe(false)
    expect(client.getQueryData(room.key)).toMatchObject({ vision: { memory: { scope: "b" } } })
    room.disconnect()
    client.clear()
})
