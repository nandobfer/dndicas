import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { Doc, applyUpdate, encodeStateAsUpdate } from "yjs"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { admit } from "@/features/campaigns/server/realtime/room"
import { controller } from "@/features/hocuspocus/server/controller"
import { currentSessionVersion } from "@/features/auth/auth-options"
import { requirePermissions } from "@/features/perfix/server/access"

vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: vi.fn(async () => 1) }))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: async (userId: string) => ({ userId }), requirePermissions: vi.fn() }))
vi.mock("@/features/campaigns/server/access", () => ({
    missing: () => Error("negado"),
    requireActiveCampaign: vi.fn(),
    requireCampaignMember: async (_: string, id: string) => ({
        member: { _id: id, role: id === "gm" ? "owner" : "player" },
        campaign: { ownerId: "gm", revision: 1, accessVersion: 1, table: { version: 1, activeScene: { sceneId: "scene" } } },
    }),
}))
vi.mock("@/features/campaigns/server/tokens", () => ({
    tokenService: async (_: boolean, _params: unknown, _req: unknown, actor: { id: string }) =>
        Response.json({
            data: {
                items: [
                    { id: "a".repeat(24), position: { x: 1, y: 2 }, canMove: true, revision: 1 },
                    ...(actor.id === "gm" ? [{ id: "b".repeat(24), position: { x: 9, y: 10 }, canMove: true, revision: 1 }] : []),
                ],
            },
        }),
}))
vi.mock("@/features/campaigns/server/drawings", () => ({
    drawingService: async () => Response.json({ data: { items: [], revision: 1 } }),
}))
vi.mock("@/features/campaigns/server/table-commands", () => ({
    commitTable: async (_: string, headers: Headers, actor: { id: string }, { cmd }: { cmd: { shape: unknown } }) => {
        const item = { id: "d", author: actor.id, shape: cmd.shape }
        return Response.json({ data: {
            revision: 2, drawingRevision: 2, updates: [{ id: item.id, after: item }],
            cursor: { sequence: 2, undo: headers.get("X-Operation") },
        } })
    },
}))

const scope = { id: "table", sceneId: "scene", version: 1, accessVersion: 1 }
const actor = (id: string) => ({ id, realUserId: id, viewAs: "none", sessionVersion: 1, expires: Date.now() + 60000 })
let receive: Parameters<typeof controller>[1], close: () => void, doc: Doc
const send = vi.fn(),
    revoke = vi.fn(),
    flush = vi.fn(async () => {}),
    grant = vi.fn(async (clientId: number) => ({ id: String(clientId), token: "", until: Date.now() + 30000, url: "", name: "" }))
const message = (id: string, m: unknown) => receive({ id, type: "message", payload: JSON.stringify(m) })
beforeEach(() => {
    vi.clearAllMocks()
    doc = new Doc()
    vi.mocked(controller).mockImplementation(async (_, onEvent, end) => {
        receive = onEvent
        close = () => {
            end()
            doc.destroy()
        }
        return { send, revoke, grant, close, doc, flush }
    })
})
afterEach(() => close?.())
async function joined() {
    await Promise.all([admit(scope, actor("gm"), 1, false), admit(scope, actor("p"), 2, true)])
    for (const id of ["1", "2"]) receive({ id, type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "roster" })))
}
it("abre uma vez, aguarda a confirmação da projeção e filtra movimento misto", async () => {
    await joined()
    expect(controller).toHaveBeenCalledOnce()
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(grant.mock.invocationCallOrder[0])
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.at(-1)![1].session
    message("1", {
        type: "frame",
        session,
        sequence: 1,
        value: {
            action: "move",
            free: true,
            position: { x: 4, y: 5 },
            targets: ["b", "a"].map((x) => ({ id: x.repeat(24), revision: 1 })),
        },
    })
    await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith(
            "2",
            expect.objectContaining({ items: [{ id: "a".repeat(24), revision: 1, position: { x: -4, y: -3 } }] }),
        ),
    )
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "2"))).not.toContain("b".repeat(24))
    expect(doc.getMap("drawings").size).toBe(0)
})
it("associa a medição à operação e projeta os pontos e opções no documento do observador", async () => {
    await joined()
    message("2", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.at(-1)![1].session
    const operation = crypto.randomUUID(),
        points = [
            { x: 1, y: 2 },
            { x: 20, y: 50 },
        ]
    const shape = newShape("measure", points, { options: initialOptions })
    message("2", { type: "frame", session, sequence: 1, value: { kind: "measure", options: initialOptions, points } })
    message("2", { type: "command", operation, kind: "drawings", finish: { session, sequence: 2 }, cmd: { action: "create", shape } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "ack", operation })))
    expect(send).toHaveBeenCalledWith("1", {
        type: "finishing",
        member: "p",
        operation,
        session,
        sequence: 2,
        visual: {
            kind: "measure", points, options: initialOptions,
            style: { color: shape!.color, stroke: shape!.stroke, opacity: shape!.opacity },
        },
    })
    const observer = new Doc()
    applyUpdate(observer, encodeStateAsUpdate(doc))
    expect(observer.getMap("metadata").get("operation")).toBe(operation)
    expect(send).toHaveBeenCalledWith("2", { type: "history", cursor: { sequence: 2, undo: operation } })
    expect(send).not.toHaveBeenCalledWith("1", expect.objectContaining({ type: "history" }))
    expect(observer.getMap("drawings").get("d")).toMatchObject({ shape, author: "p" })
    observer.destroy()
})
it("entrega a geometria final enquanto um comando anterior ainda bloqueia a fila", async () => {
    await joined()
    message("2", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.at(-1)![1].session
    const operation = crypto.randomUUID(),
        shape = newShape("line", [
            { x: 0, y: 0 },
            { x: 50, y: 80 },
        ])
    message("2", { type: "frame", session, sequence: 1, value: { kind: "preview", shape } })
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
        release = resolve
    })
    vi.mocked(currentSessionVersion).mockImplementationOnce(async () => {
        await blocked
        return 1
    })
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await Promise.resolve()
    message("2", { type: "command", operation, kind: "drawings", finish: { session, sequence: 2 }, cmd: { action: "create", shape } })
    try {
        vi.useFakeTimers()
        await vi.advanceTimersByTimeAsync(2000)
        expect(send).toHaveBeenCalledWith(
            "1",
            expect.objectContaining({ type: "finishing", operation, visual: { kind: "preview", shape } }),
        )
        expect(doc.getMap("drawings").size).toBe(0)
    } finally {
        vi.useRealTimers()
        release()
    }
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "ack", operation })))
})
it("projeta apenas o retorno confirmado do serviço de desenhos e recusa identidade forjada", async () => {
    await joined()
    const operation = crypto.randomUUID()
    message("2", {
        type: "command",
        kind: "drawings",
        operation,
        cmd: {
            action: "create",
            shape: {
                kind: "note",
                text: "Mapa",
                points: [{ x: 1, y: 2 }],
                stroke: 2,
                color: "#123456",
                opacity: 1,
                font: 14,
                rotation: 0,
                fill: false,
            },
        },
    })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "ack", operation })))
    expect(doc.getMap("drawings").get("d")).toMatchObject({ id: "d", author: "p", shape: { text: "Mapa" } })
    expect(doc.getMap("metadata").get("revision")).toBe(2)
    message("2", { type: "reserve", order: 2, requestId: crypto.randomUUID(), member: "gm" })
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("2"))
})
it("nega publicação antiga, perda de perfil, identidade inválida e expiração antes do ingresso", async () => {
    await expect(admit({ ...scope, version: 3 }, actor("gm"), 1, false)).rejects.toThrow()
    vi.mocked(requirePermissions).mockImplementationOnce(() => {
        throw Error("perfil")
    })
    await expect(admit(scope, actor("p"), 2, true)).rejects.toThrow()
    vi.mocked(currentSessionVersion).mockResolvedValueOnce(2)
    await expect(admit(scope, actor("p"), 2, true)).rejects.toThrow()
    await expect(admit(scope, { ...actor("p"), expires: 0 }, 2, true)).rejects.toThrow()
    expect(controller).not.toHaveBeenCalled()
})
