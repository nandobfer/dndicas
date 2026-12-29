/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { Doc, encodeStateAsUpdate } from "yjs"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments, type Batch } from "@/features/campaigns/vision/reconciliation"
import type { Vision } from "@/features/campaigns/vision/schema"
import type { Campaign } from "@/features/campaigns/types"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
import { DrawnTokens } from "@/features/campaigns/tokens/reconciliation"
vi.mock("@/lib/api", () => ({ api: {} }))
const token = (id: string, x: number, revision = 1): Board["items"][number] => ({
    ...newToken({ kind: "character", characterId: id, name: id }, id, revision, { x, y: 35 }, 1),
    color: "#fff",
    canFrame: false,
    canMove: false,
})
const walls: [number, number, number, number][] = [[0, 0, 0, 70]]
function observer(role: "owner" | "player" = "player") {
    const client = new QueryClient(),
        session = new TableSession({ id: "c", me: { userId: "p", role } } as Campaign, "scene", 1, client, vi.fn())
    session.ready = true
    const receive = (m: object) => session.receive(m as Parameters<TableSession["receive"]>[0])
    let generation = 0
    const publish = (items: Board["items"], patch: Partial<Batch> = {}, vision: Partial<Vision> = {}) => {
        const revision = ++generation
        const board: Board = { version: 1, revision, conflicts: [], items, vision: { shared: true, empty: false, ...vision } }
        fragments({ board, revision, ...patch }, revision).forEach(receive)
        return client.getQueryData<Board>(session.key)!
    }
    const drag = (revision: number, x: number, id = "g") =>
        receive({ type: "frame", member: "p", session: id, sequence: 1, items: [{ id: "a", revision, position: { x, y: 35 } }], gone: ["b"] })
    /** Onde o Canvas pinta cada token, dado o quadro que ele já aplicou. */
    const painted = (board: Board) => {
        session.beginFrame(Date.now() + 1000)
        return Object.fromEntries(new DrawnTokens().compose(board.items, session.motion(), [], session.glimpse).map((t) => [t.id, t.position.x]))
    }
    const end = () => {
        session.disconnect()
        client.clear()
    }
    return { client, session, receive, publish, drag, painted, end }
}
it("revoga só o ocupante sem cobrir a mesa nem perder as paredes já recebidas", () => {
    const { client, session, publish, end } = observer()
    publish([token("a", 35)], {}, { walls })
    const kept = client.getQueryData<Board>(session.key)!.vision!.walls
    expect(kept).toEqual(walls)
    const next = publish([], { revoked: ["a"], order: [] })
    expect(next.items).toEqual([])
    expect(next.vision!.walls).toBe(kept)
    expect(session.switching).toBe(false)
    end()
})
it.each<[string, Record<string, number>]>([
    ["soltar", { a: 105, b: 70 }],
    ["recusar", { a: 35, b: 70 }],
    ["arrastar de novo", { a: 161 }],
    ["revogar", { b: 70 }],
])("mantém o quadro anterior até o Canvas aplicar o novo: %s", (action, after) => {
    const { session, publish, drag, painted, end } = observer()
    session.bindCanvas(vi.fn())
    const first = publish([token("a", 35), token("b", 70)])
    session.rendered(first)
    drag(1, 99)
    expect(painted(first)).toEqual({ a: 99 })
    const revoked = action === "revogar",
        refused = action === "recusar"
    if (refused) session.receive({ type: "frame", member: "p", session: "g", sequence: 2 } as never)
    const next = revoked
        ? publish([], { revoked: ["a"], order: ["b"] })
        : refused
          ? first
          : publish([token("a", 105, 2)], { order: ["a", "b"] })
    if (action === "arrastar de novo") drag(2, 161, "h")
    // Uma recusa não traz quadro novo: a posição confirmada volta na hora.
    if (!refused) expect(painted(first)).toEqual({ a: 99 })
    session.rendered(first)
    if (!refused) expect(painted(first)).toEqual({ a: 99 })
    session.rendered(next)
    expect(painted(next)).toEqual(after)
    end()
})
it("solta o quadro retido no prazo se o Canvas nunca aplicar o novo", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
        const { session, publish, drag, end } = observer()
        session.bindCanvas(vi.fn())
        session.rendered(publish([token("a", 35)]))
        drag(1, 99)
        publish([token("a", 105, 2)])
        vi.advanceTimersByTime(1400)
        session.tick()
        expect(session.frames()).toHaveLength(1)
        vi.advanceTimersByTime(200)
        session.tick()
        expect(session.frames()).toHaveLength(0)
        end()
    } finally {
        vi.useRealTimers()
    }
})
it.each(["trocar de observador", "cobrir", "reconectar"])("não deixa arraste, luz nem revelado da perspectiva anterior: %s", (action) => {
    const { session, receive, publish, drag, end } = observer("owner")
    session.bindCanvas(vi.fn())
    session.rendered(publish([token("a", 35)]))
    drag(1, 99)
    publish([token("a", 105, 2)])
    receive({ type: "glimpse", first: true, last: true, chunk: JSON.stringify({ items: [token("c", 10)], drawings: [] }) })
    if (action === "trocar de observador") session.observe("outro")
    else if (action === "cobrir") receive({ type: "cover" })
    else session.disconnect()
    expect(session.frames()).toEqual([])
    expect(session.glimpse).toBeUndefined()
    end()
})
it("o revelado que chega durante a espera entra só com o quadro novo", () => {
    const { session, receive, publish, painted, end } = observer()
    session.bindCanvas(vi.fn())
    const first = publish([token("a", 35)])
    session.rendered(first)
    const reveal = (items: Board["items"]) => receive({ type: "glimpse", first: true, last: true, chunk: JSON.stringify({ items, drawings: [] }) })
    reveal([token("c", 200)])
    // O token revelado passa a fazer parte do quadro na soltura: não pode sumir entre um e outro.
    const next = publish([token("a", 180, 2), token("c", 200)])
    reveal([])
    expect(painted(first)).toEqual({ a: 35, c: 200 })
    session.rendered(next)
    expect(painted(next)).toEqual({ a: 180, c: 200 })
    end()
})
it("remove paredes, ocupantes e desenhos na mesma geração e rejeita o lote revogado", () => {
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
            vision: {
                shared: open,
                empty: !open,
                walls: open ? Array.from({ length: 3000 }, () => [7, 7, 7, 7] as const).map((w) => [...w]) : [],
            },
        }
        return fragments(
            {
                board,
                revision: 1,
                order: open ? ["privado"] : [],
                revoked: open ? [] : ["privado"],
                document,
            },
            open ? 1 : 2,
        )
    }
    const old = batch(true)
    receive(old[0])
    expect(session.switching).toBe(true)
    expect(client.getQueryData(session.key)).toBeUndefined()
    old.slice(1).forEach(receive)
    const state = () => JSON.stringify([client.getQueryData(session.key), client.getQueryData(session.drawingKey)])
    expect(state()).toContain("privado")
    expect(state()).toContain("7,7,7,7")
    const next = old.map((m) => ({ ...m, generation: 2 }))
    receive(next[0])
    expect(session.switching).toBe(false)
    next.slice(1).forEach(receive)
    batch(false).forEach((m) => receive({ ...m, generation: 3 }))
    old.forEach(receive)
    expect(state()).not.toContain("privado")
    expect(state()).not.toContain("7,7,7,7")
    expect(session.switching).toBe(false)
    session.disconnect()
    client.clear()
})

it("um quadro da perspectiva anterior que chega depois do lote não ressuscita o gesto encerrado", () => {
    const { session, receive, publish, end } = observer()
    const frame = (generation: number, delivery: number) =>
        receive({ type: "frame", member: "p", session: "g", sequence: delivery, delivery, generation, items: [{ id: "a", revision: 1, position: { x: 99, y: 35 } }] })
    publish([token("a", 35)])
    frame(1, 1)
    expect(session.frames()).toHaveLength(1)
    publish([token("a", 105, 2)], { ended: ["g"] })
    frame(1, 2)
    expect(session.frames()).toHaveLength(0)
    end()
})
