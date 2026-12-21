/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"
import { QueryClient } from "@tanstack/react-query"
import { nextActing } from "@/features/campaigns/table/acting"
import { useActingToken } from "@/features/campaigns/hooks/useActingToken"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"

const a = "a".repeat(24),
    b = "b".repeat(24)
const session = () => new TableSession({ id: "c", me: { userId: "u" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
type Reserved = Parameters<TableSession["receive"]>[0]

it("um único token selecionado age; vários ou a limpeza na seleção voltam ao padrão", () => {
    expect(nextActing(undefined, [a], "select")).toBe(a)
    expect(nextActing(a, [a, b], "select")).toBeUndefined()
    expect(nextActing(a, [], "select")).toBeUndefined()
    expect(nextActing(a, [], "pan")).toBeUndefined()
})

it("a troca para desenho, medida ou marcador limpa a seleção sem apagar o token ativo", () => {
    for (const mode of ["ping", "draw", "measure", "text", "note"]) expect(nextActing(a, [], mode)).toBe(a)
})

it("passar por Apontar e voltar à seleção vazia devolve o padrão antes da próxima rolagem", () => {
    const room = session()
    const { rerender } = renderHook(({ selection, mode }) => useActingToken(room, selection, mode), {
        initialProps: { selection: [{ type: "token", id: a }], mode: "select" },
    })
    expect(room.acting).toBe(a)
    // Entrar em Apontar limpa a seleção visual, mas o NPC continua agindo.
    rerender({ selection: [], mode: "ping" })
    expect(room.acting).toBe(a)
    // De volta à seleção, sem nada selecionado (clique no vazio não muda a seleção já vazia).
    rerender({ selection: [], mode: "select" })
    expect(room.acting).toBeUndefined()
})

it("congela o token do início do gesto e do cursor no pedido", () => {
    const room = session()
    const sent: Record<string, unknown>[] = []
    Object.assign(room, { ready: true, send: (data: Record<string, unknown>) => sent.push(data) })
    room.setActing(a)
    room.cursor({ x: 1, y: 1 })
    expect(sent.at(-1)).toMatchObject({ type: "cursor", as: a })
    room.setActing(null)
    room.lastCursor = 0
    room.cursor({ x: 2, y: 2 })
    expect(sent.at(-1)).not.toHaveProperty("as")
})

it("o marcador local guarda o nome da própria reserva: pendente até a confirmação e imune à nova seleção", () => {
    const room = session()
    const sent: Record<string, unknown>[] = []
    Object.assign(room, { ready: true, send: (data: Record<string, unknown>) => sent.push(data) })
    room.setActing(b)
    room.begin({ kind: "ping", at: { x: 0, y: 0 } } as Parameters<TableSession["begin"]>[0])
    const first = sent.at(-1) as { requestId: string }
    expect(first).toMatchObject({ type: "reserve", as: b })
    // Antes da confirmação não aparece o nome da conta.
    expect(room.actingName()).toBe("…")
    room.setActing(null)
    expect(room.actingName()).toBe("…")
    room.receive({ type: "reserved", requestId: first.requestId, session: crypto.randomUUID(), name: "Lobo" } as Reserved)
    expect(room.actingName()).toBe("Lobo")
    // Um novo marcador sem token não herda o nome; a confirmação atrasada do anterior não o altera.
    room.begin({ kind: "ping", at: { x: 1, y: 1 } } as Parameters<TableSession["begin"]>[0])
    const second = sent.at(-1) as { requestId: string }
    expect(room.actingName()).toBe("…")
    room.receive({ type: "reserved", requestId: first.requestId, session: crypto.randomUUID(), name: "Lobo" } as Reserved)
    expect(room.actingName()).toBe("…")
    room.receive({ type: "reserved", requestId: second.requestId, session: crypto.randomUUID(), name: "mestre" } as Reserved)
    expect(room.actingName()).toBe("mestre")
    // Duas reservas do mesmo token com nomes diferentes (token renomeado): a nova não herda o nome antigo.
    room.setActing(b)
    room.begin({ kind: "ping", at: { x: 2, y: 2 } } as Parameters<TableSession["begin"]>[0])
    const third = sent.at(-1) as { requestId: string }
    expect(third).toMatchObject({ type: "reserve", as: b })
    expect(room.actingName()).toBe("…")
    room.receive({ type: "reserved", requestId: third.requestId, session: crypto.randomUUID(), name: "Lobo Cinzento" } as Reserved)
    expect(room.actingName()).toBe("Lobo Cinzento")
})
