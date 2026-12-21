import { expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { nextActing } from "@/features/campaigns/table/acting"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"

const a = "a".repeat(24),
    b = "b".repeat(24)

it("um único token selecionado age; vários ou a limpeza na seleção voltam ao padrão", () => {
    expect(nextActing(undefined, [a], "select")).toBe(a)
    expect(nextActing(a, [a, b], "select")).toBeUndefined()
    expect(nextActing(a, [], "select")).toBeUndefined()
    expect(nextActing(a, [], "pan")).toBeUndefined()
})

it("a troca para desenho, medida ou marcador limpa a seleção sem apagar o token ativo", () => {
    for (const mode of ["ping", "draw", "measure", "text", "note"]) expect(nextActing(a, [], mode)).toBe(a)
})

it("congela o token do início do gesto e do cursor no pedido e usa o nome devolvido pela sala", () => {
    const room = new TableSession({ id: "c", me: { userId: "u" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    const sent: Record<string, unknown>[] = []
    Object.assign(room, { ready: true, send: (data: Record<string, unknown>) => sent.push(data) })
    room.setActing(a)
    room.cursor({ x: 1, y: 1 })
    expect(sent.at(-1)).toMatchObject({ type: "cursor", as: a })
    room.setActing(null)
    room.lastCursor = 0
    room.cursor({ x: 2, y: 2 })
    expect(sent.at(-1)).not.toHaveProperty("as")
    room.setActing(b)
    room.begin({ kind: "ping", at: { x: 0, y: 0 } } as Parameters<TableSession["begin"]>[0])
    const reserve = sent.at(-1) as { requestId: string }
    expect(reserve).toMatchObject({ type: "reserve", as: b })
    // Trocar a seleção no meio do gesto não muda o token da reserva repetida.
    room.setActing(null)
    room.receive({ type: "reserved", requestId: reserve.requestId, session: crypto.randomUUID(), name: "Lobo" } as Parameters<TableSession["receive"]>[0])
    room.setActing(b)
    expect(room.actingName()).toBe("Lobo")
})
