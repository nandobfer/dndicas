/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { Doc, encodeStateAsUpdate } from "yjs"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import type { Campaign } from "@/features/campaigns/types"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
import { projected } from "@/features/campaigns/tokens/reconciliation"
vi.mock("@/lib/api", () => ({ api: {} }))
it("revoga só o ocupante sem cobrir ou decodificar de novo o terreno autorizado", async () => {
    const client = new QueryClient()
    const session = new TableSession({ id: "c", me: { userId: "p", role: "player" } } as Campaign, "scene", 1, client, vi.fn())
    const decode = vi
        .spyOn(HTMLImageElement.prototype, "decode")
        .mockResolvedValueOnce(undefined)
        .mockReturnValue(new Promise(() => {}))
    const receive = (m: object) => session.receive(m as Parameters<TableSession["receive"]>[0])
    const enemy = {
        ...newToken({ kind: "npc", name: "Inimigo", npcId: "n" }, "a", 1, { x: 35, y: 35 }, 1),
        color: "#fff",
        canFrame: false,
        canMove: false,
    }
    const board: Board = {
        version: 1,
        revision: 1,
        conflicts: [],
        items: [enemy],
        vision: { shared: false, empty: false, tiles: { "0:0": "webp" } },
    }
    try {
        session.ready = true
        fragments({ board, revision: 1, removed: [] }, 1).forEach(receive)
        await vi.waitFor(() => expect(client.getQueryData<Board>(session.key)?.items).toHaveLength(1))
        const img = session.terrain.mask("0:0", "webp")
        expect(img).toBeDefined()
        fragments(
            {
                board: {
                    ...board,
                    items: [],
                    revision: 2,
                    vision: { ...board.vision!, tiles: {} },
                },
                revision: 2,
                removed: [],
                revoked: ["a"],
                order: [],
            },
            2,
        ).forEach(receive)
        expect(client.getQueryData<Board>(session.key)?.items).toEqual([])
        expect(session.switching).toBe(false)
        expect(session.terrain.mask("0:0", "webp")).toBe(img)
        expect(decode).toHaveBeenCalledOnce()
    } finally {
        decode.mockRestore()
        session.disconnect()
        client.clear()
    }
})
it.each(["confirmar", "cancelar", "revogar", "trocar"])("observador durante a decodificação: %s", async (action) => {
    const client = new QueryClient()
    const session = new TableSession({ id: "c", me: { userId: "m", role: "owner" } } as Campaign, "scene", 1, client, vi.fn())
    session.ready = true
    const receive = (m: object) => session.receive(m as Parameters<TableSession["receive"]>[0])
    const token = {
        ...newToken({ kind: "character", characterId: "a", name: "Lia" }, "a", 1, { x: 35, y: 35 }, 1),
        color: "#fff",
        canFrame: false,
        canMove: false,
    }
    const board: Board = {
        version: 1,
        revision: 1,
        conflicts: [],
        items: [token],
        vision: { shared: true, empty: false, tiles: {} },
    }
    fragments({ board, revision: 1, removed: [] }, 1).forEach(receive)
    const x = () => projected(client.getQueryData<Board>(session.key)!.items, session.frames())[0]?.position.x
    receive({
        type: "frame",
        member: "p",
        sequence: 1,
        items: [{ id: "a", revision: 1, position: { x: 99, y: 35 } }],
    })
    session.terrainPreview = { at: Date.now(), parts: [{ x: 0, y: 0, w: 256, h: 256 }] }
    expect(x()).toBe(99)
    session.bindCanvas(vi.fn())
    const decoding = Promise.withResolvers<void>()
    const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(decoding.promise)
    try {
        const revoked = action === "revogar"
        const next = {
            ...board,
            revision: 2,
            items: revoked ? [] : [{ ...token, revision: 2, position: { x: 105, y: 35 } }],
            vision: { ...board.vision!, tiles: { "0:0": "webp" } },
        }
        fragments(
            {
                board: next,
                revision: 2,
                removed: [],
                revoked: revoked ? ["a"] : [],
            },
            2,
        ).forEach(receive)
        expect(decode).toHaveBeenCalledOnce()
        if (action === "trocar") session.observe("outro")
        if (action === "cancelar") {
            receive({ type: "frame", member: "p", sequence: 2 })
            receive({
                type: "terrain-preview",
                first: true,
                last: true,
                chunk: "{}",
            })
        }
        if (action === "confirmar") {
            expect(x()).toBe(99)
            expect(session.terrainPreview).toBeDefined()
        } else {
            expect(session.frames()).toHaveLength(0)
            expect(session.terrainPreview).toBeUndefined()
        }
        decoding.resolve()
        await new Promise((resolve) => setTimeout(resolve))
        if (action === "confirmar") {
            await vi.waitFor(() => expect(x()).toBe(105))
            expect(projected(board.items, session.frames())[0].position.x).toBe(99)
            session.renderedTokens(2)
        }
        await vi.waitFor(() => expect(x()).toBe(revoked ? undefined : action === "trocar" ? 35 : 105))
        expect(session.frames()).toHaveLength(0)
        expect(session.terrainPreview).toBeUndefined()
    } finally {
        decode.mockRestore()
        session.disconnect()
        client.clear()
    }
})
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
            vision: {
                shared: open,
                empty: !open,
                tiles: open ? { "0:0": "privado".repeat(3000) } : {},
            },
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
