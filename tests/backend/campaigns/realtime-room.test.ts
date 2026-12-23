import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { corridor } from "./barrier-fixture"
import { projectBarriers, readBarrierGeometry } from "@/features/campaigns/server/barrier-scenes"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
vi.mock("@/features/campaigns/server/barrier-scenes", async (importOriginal) => {
    const original: object = await importOriginal()
    return { ...original, readBarrierGeometry: vi.fn() }
})
vi.mock("@/features/campaigns/barriers/collision", async (importOriginal) => {
    const original: typeof import("@/features/campaigns/barriers/collision") = await importOriginal()
    return { ...original, validPrefix: vi.fn(original.validPrefix) }
})
import { validPrefix } from "@/features/campaigns/barriers/collision"
let geometry: ReturnType<typeof corridor> | undefined
let campaignRevision = 1
let moved = false
// Com a soltura, o observador projetado também anda: a perspectiva muda e a reconstrução recorta blocos novos.
let observerMoves = false
// Com a soltura, o token "b" entra na visão de todos os jogadores.
let reveal = false
// O movimento gravado afeta só um token fora da visão: o quadro projetado aos jogadores não muda.
let unseenMove = false
import { Doc, applyUpdate, encodeStateAsUpdate } from "yjs"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { admit } from "@/features/campaigns/server/realtime/room"
import {presentations} from '@/features/campaigns/server/media/realtime'
vi.mock('@/features/campaigns/models/media',()=>({Shares:{exists:async({recipients}:{recipients:string})=>recipients==='p'}}))
import { QueryClient } from "@tanstack/react-query"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { projectScene, type Perspective } from "@/features/campaigns/server/vision-projection"
import { daylight } from "@/features/campaigns/vision/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import type { encodePreview, rasterPreview } from "@/features/campaigns/server/vision-assets"
import { visionPool } from "@/features/campaigns/server/vision-pool"
import type { tokenService } from "@/features/campaigns/server/tokens"
const reading = vi.fn(async () => {})
// "group": o token "b" fica oculto dos jogadores, no mesmo grupo de "a" e com luz própria.
// "hidden": "a" e "b" ficam ocultos e agrupados, só "b" tem luz, e o jogador vê apenas o próprio token "c".
// "both": como "hidden", mas "c" também leva uma tocha, que o jogador pode arrastar.
let torches: false | "pair" | "dark" | "group" | "hidden" | "both" = false
let hiddenIntensity = 1
let hiddenReach = 2
// A luz de "b" começa no mesmo ponto da tocha de "c".
let overlapped = false
let playerView: Perspective | undefined
const secret = () => torches === "hidden" || torches === "both"
const grouped = () => (torches === "group" || secret() ? "g" : undefined)
let enemy = false
type Lights = Perspective["lights"]
const preview = vi.fn(async (_view: Perspective, lights: Lights, ..._: unknown[]): Promise<object> => ({ origins: lights.map((l) => l.origin.x) }))
const rasterize = vi.fn(async (..._: unknown[]): Promise<Record<string, string>> => ({}))
// Recorte simulado: o próprio conteúdo é a assinatura. O recorte real já traz a sua.
const raster = async (...args: Parameters<typeof preview>) => {
    const parts = await preview(...args)
    return "signature" in parts ? parts : { signature: JSON.stringify(parts), parts }
}
const encode = vi.fn(async (raster: { parts: object }): Promise<object> => raster.parts)
vi.mock("@/features/campaigns/server/vision-assets", () => ({
    tileCache: () =>
        Object.assign((...args: unknown[]) => rasterize(...args), {
            raster: (...args: Parameters<typeof preview>) => raster(...args),
            encode: (raster: { parts: object }) => encode(raster),
            dispose() {},
        }),
}))
/** Recorte e compressão reais para o jogador, com o único bloco do mapa; os demais não recebem prévia. */
async function realTiles() {
    const assets: { rasterPreview: typeof rasterPreview; encodePreview: typeof encodePreview } = await vi.importActual(
        "@/features/campaigns/server/vision-assets",
    )
    const { visionPool } = await vi.importActual<typeof import("@/features/campaigns/server/vision-pool")>("@/features/campaigns/server/vision-pool")
    const poolRoom = visionPool().register()
    preview.mockImplementation((view, lights, _keys, _metrics, frame, known) => {
        const keys = view === playerView ? ["0:0"] : []
        return assets.rasterPreview(poolRoom, { width: 256, height: 256 }, view, lights, keys, undefined, frame as Lights[] | undefined, known as never)
    })
    encode.mockImplementation((raster) => assets.encodePreview(poolRoom, raster as never))
    return () => {
        preview.mockImplementation(async (_view, lights) => ({ origins: lights.map((l) => l.origin.x) }))
        encode.mockImplementation(async (raster) => raster.parts)
    }
}
import { controller } from "@/features/hocuspocus/server/controller"
import { currentSessionVersion } from "@/features/auth/auth-options"
import { requirePermissions } from "@/features/perfix/server/access"
const commit = vi.hoisted(() => vi.fn())
const rollPosition = vi.hoisted(() => vi.fn(async (_: string, __: { memberId: string; owner: boolean }, ___?: number) => 1))
vi.mock("@/features/campaigns/server/dice-rolls", () => ({ commitRoll: commit, rollPosition }))
const checks = vi.hoisted(() => ({ openCheck: vi.fn(), cancelCheck: vi.fn(), dismissCheck: vi.fn(), checkViews: vi.fn() }))
vi.mock("@/features/campaigns/server/checks", () => checks)
const acting = vi.hoisted(() => vi.fn(async (_: unknown, a: { owner: boolean }, token?: string): Promise<string> => (token ? "Lobo" : a.owner ? "mestre" : "Lia")))
const sound = vi.hoisted(() => ({ commitSound: vi.fn(), readSound: vi.fn() }))
vi.mock("@/features/campaigns/server/sound/state", () => sound)
const playback = vi.hoisted(() => ({ commitPlayback: vi.fn(), readPlayback: vi.fn(), playbackListeners: new Set<(notice: object) => void>() }))
vi.mock("@/features/campaigns/server/map-playback", () => playback)
const projection = vi.hoisted(() => ({ sequence: 1 }))
vi.mock("@/features/campaigns/server/combat-dto", async (importOriginal) => {
    const original: object = await importOriginal()
    return { ...original, roomProjection: async () => () => ({ sequence: projection.sequence, revision: projection.sequence, encounter: "e", status: "active", round: projection.sequence, actors: [] }) }
})
import { refreshCombat } from "@/features/campaigns/server/combat-refresh"
import { soundListeners } from "@/features/campaigns/server/sound/realtime"
import { DomainError } from "@/lib/api/route"
vi.mock("@/features/campaigns/server/acting", () => ({ resolveActing: acting }))

vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
const logged = vi.hoisted(() => vi.fn())
vi.mock("@/lib/logger", async (importOriginal) => {
    const original: typeof import("@/lib/logger") = await importOriginal()
    return {
        ...original,
        loggerFor: (bindings: Record<string, unknown>) =>
            bindings.module === "campaign-vision" ? { info: (data: object, msg: string) => logged({ ...bindings, ...data }, msg), warn: (data: object, msg: string) => logged({ ...bindings, ...data }, msg) } : original.loggerFor(bindings),
    }
})
vi.mock("@/features/auth/auth-options", () => ({ currentSessionVersion: vi.fn(async () => 1) }))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: async (userId: string) => ({ userId }), requirePermissions: vi.fn() }))
vi.mock("@/features/campaigns/server/access", () => ({
    missing: () => Error("negado"),
    requireActiveCampaign: vi.fn(),
    requireCampaignMember: async (_: string, id: string) => ({
        member: { _id: id, role: id === "gm" ? "owner" : "player" },
        campaign: {
            ownerId: "gm",
            revision: campaignRevision,
            accessVersion: 1,
            table: { version: 1, activeScene: { sceneId: "scene", grid: { size: 70 } } },
        },
    }),
}))
vi.mock("@/features/campaigns/server/tokens", () => ({
    tokenService: async (
        _: boolean,
        _params: unknown,
        _req: unknown,
        actor: { id: string },
        _live: boolean,
        observe: Parameters<typeof tokenService>[5],
    ) => {
        if (observe) {
            await reading()
            const t = newToken(
                { kind: "character", characterId: "a", name: "Lia" },
                "a".repeat(24),
                1,
                observerMoves && moved ? { x: 21, y: 5 } : { x: 1, y: 2 },
                1,
            )
            const light = { enabled: true, bright: 2, dim: 1, intensity: 1, angle: 360, direction: 0, color: "#ffffff" }
            const view = projectScene(
                torches
                    ? [
                          ...(secret() ? [{ ...t, id: "c".repeat(24), light: torches === "both" ? light : undefined }] : []),
                          { ...t, light: secret() ? undefined : light, groupId: grouped() },
                          {
                              ...t,
                              id: "b".repeat(24),
                              position: overlapped ? { x: 1, y: 2 } : { x: 9, y: 10 },
                              light: torches !== "dark" ? { ...light, bright: hiddenReach, dim: hiddenReach / 2, intensity: secret() ? hiddenIntensity : 1 } : undefined,
                              groupId: grouped(),
                          },
                      ]
                    : [t],
                (token) => ({
                    view: { ...t, color: "#ffffff", canMove: true, canFrame: true },
                    key: undefined,
                    asset: undefined,
                    public: secret() ? token.id.startsWith("c") : torches !== "group" || token.id === t.id,
                    missing: false,
                    responsible: token.id.startsWith(secret() ? "c" : "a") ? "p" : "novo",
                }),
                torches
                    ? { ...emptyGraph(), ambient: { ...daylight, shared: true, level: torches === "pair" ? "bright" : "dark" } }
                    : (geometry ?? emptyGraph()),
                initialGrid,
            )(torches ? actor.id : "p")
            if (actor.id === "p") playerView = view
            observe.receive(view, { mapId: "m", mapVersionId: "v" })
        }
        return Response.json({
            data: {
                vision: { empty: false, shared: false, ...(observe?.member ? { as: observe.member } : {}) },
                items: [
                    {
                        id: (secret() && actor.id !== "gm" ? "c" : "a").repeat(24),
                        groupId: actor.id === "gm" ? grouped() : undefined,
                        position: moved ? { x: 21, y: 5 } : { x: 1, y: 2 },
                        canMove: true,
                        revision: moved ? 2 : 1,
                        rotation: 0,
                        size: { width: 1, height: 1 },
                        circle: true,
                    },
                    ...(actor.id === "gm" || (torches && !grouped()) || (enemy && !moved) || (reveal && moved)
                        ? [{ id: "b".repeat(24), position: { x: 9, y: 10 }, canMove: true, revision: 1, groupId: actor.id === "gm" ? grouped() : undefined }]
                        : []),
                ],
                barriers: geometry ? projectBarriers(geometry, "opaque", actor.id === "gm") : undefined,
            },
        })
    },
}))
vi.mock("@/features/campaigns/server/drawings", () => ({
    drawingService: async () => Response.json({ data: { items: [], revision: 1 } }),
}))
vi.mock("@/features/campaigns/server/table-commands", () => ({
    commitTable: async (_: string, headers: Headers, actor: { id: string }, { cmd }: { cmd: { shape: unknown; action: string } }) => {
        if (cmd.action === "move") {
            if (!unseenMove) moved = true
            return Response.json({ data: { revision: 2, refreshTokens: true } })
        }
        if (cmd.action === "replace") return Response.json({ data: { revision: 2, refreshBarriers: true } })
        if (cmd.action === "edit") {
            await editing?.promise
            return Response.json({ data: { revision: 2, refreshTokens: true } })
        }
        const item = { id: "d", author: actor.id, shape: cmd.shape }
        campaignRevision = 2
        return Response.json({
            data: {
                revision: 2,
                drawingRevision: 2,
                updates: [{ id: item.id, after: item }],
                cursor: { sequence: 2, undo: headers.get("X-Operation") },
            },
        })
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
let editing: PromiseWithResolvers<void> | undefined
beforeEach(() => {
    editing = undefined
    moved = false
    observerMoves = false
    reveal = false
    unseenMove = false
    enemy = false
    campaignRevision = 1
    torches = false
    geometry = undefined
    vi.clearAllMocks()
    sound.readSound.mockResolvedValue(soundView)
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
afterEach(() => {
    close?.()
    vi.useRealTimers()
})
const soundView = (owner: boolean) => ({ now: 1, channels: { musica: { title: owner ? "Vilão" : undefined, revision: 1 }, ambiente: { revision: 0 } } }) as never
async function joined() {
    await Promise.all([admit(scope, actor("gm"), 1, false), admit(scope, actor("p"), 2, true)])
    for (const id of ["1", "2"]) receive({ id, type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "roster", diceSince: 1 })))
}
it('apresenta na conexão autorizada sem incluir material no documento ou avisar outro jogador',async()=>{
 await joined();await admit(scope,actor('novo'),3,true);receive({id:'3',type:'join',payload:''});await vi.waitFor(()=>expect(send).toHaveBeenCalledWith('3',expect.objectContaining({type:'roster'})))
 const before=encodeStateAsUpdate(doc),event={type:'media-present' as const,presentationId:crypto.randomUUID(),shareId:'carta',revision:1}
 for(const present of presentations)present(scope.id,event)
 await vi.waitFor(()=>expect(send).toHaveBeenCalledWith('2',event));expect(send.mock.calls.filter(([,data])=>data.type==='media-present')).toEqual([['2',event]])
 expect(encodeStateAsUpdate(doc)).toEqual(before)
})
const sounds = (peer: string) => send.mock.calls.filter(([id, m]) => id === peer && String(m.type).startsWith("sound-")).map(([, m]) => m)
it("som: entrada tardia recebe só o estado, por papel, e o Yjs não muda", async () => {
    await joined()
    await vi.waitFor(() => expect([sounds("1"), sounds("2")].map((s) => s.length)).toEqual([1, 1]))
    expect(sounds("1")[0]).toEqual({ type: "sound-state", state: soundView(true) })
    expect(JSON.stringify(sounds("2")[0])).not.toContain("Vilão")
    const before = encodeStateAsUpdate(doc)
    const effect = { id: crypto.randomUUID(), trackId: "e".repeat(24), at: Date.now(), title: "Rugido" }
    for (const hear of soundListeners) {
        hear({ campaignId: "outra", view: soundView })
        hear({ campaignId: scope.id, view: soundView, effect })
    }
    await vi.waitFor(() => expect(sounds("2")).toHaveLength(2))
    expect(sounds("1")[1].effect.title).toBe("Rugido")
    const { title: _, ...hidden } = effect
    expect(sounds("2")[1]).toEqual({ type: "sound-effect", effect: hidden })
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(sounds("3")).toHaveLength(1))
    expect(sounds("3")[0].type).toBe("sound-state")
    expect(encodeStateAsUpdate(doc)).toEqual(before)
    close()
    expect(soundListeners.size).toBe(0)
})
it("som: confirma, recusa com motivo e não conta detalhes de falha interna", async () => {
    await joined()
    const operation = crypto.randomUUID(),
        cmd = { action: "volume", channel: "musica", volume: 30 }
    sound.commitSound.mockResolvedValueOnce({ state: soundView(true) })
    message("1", { type: "sound", operation, revision: 1, cmd })
    await vi.waitFor(() => expect(sounds("1").at(-1)).toEqual({ type: "sound-ack", operation, state: soundView(true) }))
    expect(sound.commitSound).toHaveBeenCalledWith(scope.id, { userId: "gm", realUserId: "gm" }, { operation, revision: 1, cmd })
    sound.commitSound.mockRejectedValueOnce(new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY"))
    message("2", { type: "sound", operation, revision: 1, cmd })
    await vi.waitFor(() => expect(sounds("2").at(-1)).toEqual({ type: "sound-refused", operation, error: "Somente o mestre pode fazer isso.", code: "OWNER_ONLY" }))
    sound.commitSound.mockRejectedValueOnce(Error("mongodb://interno"))
    message("1", { type: "sound", operation, revision: 1, cmd })
    await vi.waitFor(() => expect(sounds("1").at(-1)).toEqual({ type: "sound-refused", operation }))
})
it("som: o mestre comanda durante a troca de perspectiva e uma leitura lenta do mapa", async () => {
    await joined()
    const gate = Promise.withResolvers<void>()
    reading.mockClear().mockReturnValueOnce(gate.promise)
    try {
        message("1", { type: "observe", member: "a".repeat(24) })
        await vi.waitFor(() => expect(reading).toHaveBeenCalled())
        sound.commitSound.mockResolvedValueOnce({ state: soundView(true) })
        const operation = crypto.randomUUID()
        message("1", { type: "sound", operation, revision: 1, cmd: { action: "stop", channel: "musica" } })
        await vi.waitFor(() => expect(sounds("1").at(-1)).toMatchObject({ type: "sound-ack", operation }))
    } finally {
        gate.resolve()
    }
})
const playbacks = (peer: string) => send.mock.calls.filter(([id, m]) => id === peer && String(m.type).startsWith("playback-")).map(([, m]) => m)
it("vídeo do mapa: a entrada recebe o estado, o aviso fica na própria cena e o comando responde a quem pediu", async () => {
    const state = { sceneId: scope.sceneId, revision: 1 }
    playback.readPlayback.mockResolvedValue(state)
    await joined()
    await vi.waitFor(() => expect(playbacks("2")).toEqual([{ type: "playback-state", state }]))
    for (const play of playback.playbackListeners) {
        play({ campaignId: scope.id, state: { ...state, sceneId: "f".repeat(24), revision: 9 } })
        play({ campaignId: scope.id, state: { ...state, revision: 2 } })
    }
    await vi.waitFor(() => expect(playbacks("2")).toHaveLength(2))
    expect(playbacks("2")[1].state.revision).toBe(2)
    const operation = crypto.randomUUID(),
        cmd = { action: "pause" }
    playback.commitPlayback.mockResolvedValueOnce({ state: { ...state, revision: 3 } })
    message("1", { type: "playback", operation, sceneId: "a".repeat(24), revision: 2, cmd })
    await vi.waitFor(() => expect(playbacks("1").at(-1).operation).toBe(operation))
    playback.readPlayback.mockReset()
    close()
    expect(playback.playbackListeners.size).toBe(0)
})
async function torchRoom(mode: "pair" | "dark" | "group" | "hidden" | "both") {
    torches = mode
    await joined()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    async function reserve(id: string, order = 1) {
        const requestId = crypto.randomUUID()
        message(id, { type: "reserve", requestId, order })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith(id, expect.objectContaining({ type: "reserved", requestId })))
        return send.mock.calls.find(([, m]) => m.requestId === requestId)![1].session
    }
    const move = (id: string, session: string, x: number, sequence: number) =>
        message(id, {
            type: "frame",
            session,
            sequence,
            value: {
                action: "move",
                free: true,
                position: { x, y: 5 },
                targets: [{ id: (id === "3" ? "b" : id === "2" && secret() ? "c" : "a").repeat(24), revision: 1 }],
            },
        })
    const latest = (peer = "2") => send.mock.calls.filter(([id, m]) => id === peer && m.type === "terrain-preview").at(-1)?.[1].chunk
    return { reserve, move, latest }
}
it.each([false, true, "seleção mista"])("encerra a prévia de luz junto com o quadro do movimento (cancelamento=%s)", async (end) => {
    const cancel = end === true
    const { reserve, move, latest } = await torchRoom("pair")
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(latest("3")).toBeTruthy())
    send.mockClear()
    const operation = crypto.randomUUID()
    if (!cancel)
        message("2", {
            type: "command",
            operation,
            ...(end
                ? { kind: "group", cmd: { action: "move", delta: { x: 20, y: 3 }, targets: [{ type: "token", id: "a".repeat(24), revision: 1 }] } }
                : { kind: "tokens", cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: "a".repeat(24), revision: 1 }] } }),
        })
    message("2", { type: "cancel", session, sequence: 2 })
    if (cancel) {
        expect(latest("3")).toBe("{}")
        expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame", items: undefined }))
    } else {
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "ack", operation })))
        expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "perspective" }))
        expect(latest("3")).toBeUndefined()
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame" }))
    }
})
it("registra cada atualização de luz e reconstrução com tempos e contagens, sem conteúdo do mapa", async () => {
    const { reserve, move, latest } = await torchRoom("dark")
    const rebuild = logged.mock.calls.find(([, msg]) => msg === "campaign.vision.rebuild")
    expect(rebuild?.[0]).toMatchObject({
        module: "campaign-vision",
        campaignId: "table",
        totalMs: expect.any(Number),
        rasterMs: expect.any(Number),
        encodeMs: expect.any(Number),
        sendMs: expect.any(Number),
        tiles: expect.any(Number),
        bytes: expect.any(Number),
    })
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(latest()).toBe('{"origins":[21]}'))
    const light = logged.mock.calls.filter(([, msg]) => msg === "campaign.vision.light")
    expect(light.length).toBeGreaterThan(0)
    expect(light[0][0]).toMatchObject({
        queueMs: expect.any(Number),
        sendMs: expect.any(Number),
        tiles: 1,
        bytes: Buffer.byteLength('{"origins":[21]}'),
        step: expect.any(Number),
        mode: expect.stringMatching(/^(worker|process)$/),
    })
    const line = JSON.stringify(logged.mock.calls)
    expect(line).not.toContain("origins")
    expect(line).not.toMatch(/\d+:\d+/)
})
it("retira a prévia da primeira aba quando o gesto da segunda está fora da visão do observador", async () => {
    const { reserve, move } = await torchRoom("dark")
    await admit(scope, actor("p"), 4, true)
    receive({ id: "4", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("4", expect.objectContaining({ type: "roster" })))
    const observer = new TableSession({ id: scope.id, me: { userId: "novo" } } as Campaign, "scene", 1, new QueryClient(), vi.fn())
    const frames = (peer: string) => send.mock.calls.filter(([id, m]) => id === peer && m.type === "frame").map(([, m]) => m)
    const first = await reserve("2")
    move("2", first, 21, 1)
    await vi.waitFor(() => expect(frames("3")).toHaveLength(1))
    observer.receive(frames("3")[0])
    expect(observer.frames()[0].items[0].position.x).toBe(21)
    send.mockClear()
    const second = await reserve("4")
    move("4", second, 200, 1)
    await vi.waitFor(() => expect(frames("1").at(-1)).toMatchObject({ session: second, items: [{ position: { x: 200 } }] }))
    expect(frames("3")).toHaveLength(1)
    observer.receive(frames("3")[0])
    expect(observer.frames()).toHaveLength(0)
    expect(frames("3")[0]).toMatchObject({ session: first, items: [] })
})
it("entrega ao autor a prévia da única tocha no escuro e interrompe a prévia do outro jogador", async () => {
    const { reserve, move, latest } = await torchRoom("dark")
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(latest("3")).toBe('{"origins":[21]}'))
    expect(latest()).toBe('{"origins":[21]}')
    send.mockClear()
    move("2", session, 200, 2)
    await vi.waitFor(() => expect(latest()).toBe('{"origins":[200]}'))
    expect(latest("3")).toBe("{}")
    expect(send.mock.calls.filter(([id]) => id === "3").some(([, m]) => m.items?.length)).toBe(false)
})
it("leva o membro oculto do grupo na prévia: o mestre vê o token, os jogadores só a luz dele", async () => {
    const { reserve, move, latest } = await torchRoom("group")
    const session = await reserve("2")
    send.mockClear()
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(latest()).toBe('{"origins":[21,29]}'))
    await vi.waitFor(() => expect(latest("3")).toBe('{"origins":[21,29]}'))
    const items = (peer: string) => send.mock.calls.filter(([id, m]) => id === peer && m.type === "frame").at(-1)?.[1].items
    expect(items("1")).toEqual([
        expect.objectContaining({ id: "a".repeat(24), position: { x: 21, y: 5 } }),
        expect.objectContaining({ id: "b".repeat(24), position: { x: 29, y: 13 } }),
    ])
    expect(items("3")).toHaveLength(1)
    // Quem não acompanha mais o token arrastado também perde a prévia da luz do membro oculto.
    move("2", session, 200, 2)
    await vi.waitFor(() => expect(latest()).toBe('{"origins":[200,208]}'))
    expect(latest("3")).toBe("{}")
    const players = JSON.stringify(send.mock.calls.filter(([id]) => id !== "1"))
    expect(players).not.toContain("b".repeat(24))
    expect(players).not.toContain("lead")
})
it("atualiza a luz de um grupo todo oculto sem mandar nada dos tokens", async () => {
    const { reserve, move, latest } = await torchRoom("hidden")
    const session = await reserve("1")
    send.mockClear()
    move("1", session, 21, 1)
    await vi.waitFor(() => expect(latest()).toBe('{"origins":[29]}'))
    const sent = send.mock.calls.filter(([id]) => id === "2").map(([, m]) => m)
    expect(sent.map((m) => m.type)).toEqual(["terrain-preview"])
    expect(JSON.stringify(sent)).not.toMatch(/a{24}|b{24}|lead/)
    message("1", { type: "cancel", session, sequence: 2 })
    await vi.waitFor(() => expect(latest()).toBe("{}"))
})
it("não avisa o jogador quando a luz oculta se move sem mudar o que ele vê", async () => {
    const { reserve, move } = await torchRoom("hidden")
    const session = await reserve("1")
    send.mockClear()
    preview.mockClear()
    preview.mockResolvedValue({} as never)
    try {
        move("1", session, 21, 1)
        await vi.waitFor(() => expect(preview).toHaveBeenCalled())
        message("1", { type: "cancel", session, sequence: 2 })
        await new Promise((r) => setTimeout(r, 50))
        expect(send.mock.calls.filter(([id]) => id === "2")).toEqual([])
    } finally {
        preview.mockImplementation(async (_view, lights) => ({ origins: lights.map((l) => l.origin.x) }))
    }
})
it.each(["apagada", "sem efeito na tela", "parada com efeito"])(
    "não repete a prévia da tocha do jogador por causa de um grupo oculto com luz %s",
    async (light) => {
        // A tocha do jogador vem primeiro. Sem efeito, a luz oculta só muda o recorte pela área, que o `frame` iguala.
        const effect = light === "parada com efeito"
        hiddenIntensity = light === "apagada" ? 0 : 1
        preview.mockImplementation(async (_view, lights, _keys, _metrics, frame) => {
            const origins = lights.map((l) => l.origin.x)
            return { origins: frame && !effect ? origins.slice(0, 1) : origins }
        })
        let now = Date.now()
        const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
        const settle = () => new Promise((r) => setTimeout(r, 30))
        try {
            const { reserve, move } = await torchRoom("both")
            const lights = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "terrain-preview").map(([, m]) => m.chunk)
            const player = await reserve("2"),
                master = await reserve("1")
            move("2", player, 21, 1)
            await vi.waitFor(() => expect(lights()).toHaveLength(1))
            move("1", master, 31, 1)
            await settle()
            // Só um efeito real na tela justifica o recorte novo.
            expect(lights()).toHaveLength(effect ? 2 : 1)
            send.mockClear()
            for (let i = 2; i < 6; i++) {
                now += 50
                move("1", master, effect ? 31 : 31 + i, i)
                await settle()
            }
            expect(lights()).toEqual([])
            // O gesto que o jogador acompanha continua renovando a prévia, mesmo parado.
            now += 300
            move("2", player, 21, 2)
            await vi.waitFor(() => expect(lights()).toHaveLength(1))
            // Encerrar o gesto oculto sem efeito também não avisa nada.
            send.mockClear()
            message("1", { type: "cancel", session: master, sequence: 6 })
            await settle()
            expect(lights()).toHaveLength(effect ? 1 : 0)
        } finally {
            clock.mockRestore()
            hiddenIntensity = 1
            preview.mockImplementation(async (_view, lights) => ({ origins: lights.map((l) => l.origin.x) }))
        }
    },
)
it.each(["jogador", "mestre"])("escurece a área quando a tocha e a luz oculta sobrepostas saem juntas, com o %s por último", async (last) => {
    const restore = await realTiles()
    overlapped = true
    try {
        const { reserve, move } = await torchRoom("both")
        const parts = (): { r: number[]; d: string }[] =>
            send.mock.calls.filter(([id, m]) => id === "2" && m.type === "terrain-preview").map(([, m]) => JSON.parse(m.chunk)["0:0"])
        const [first, second] = last === "jogador" ? ["1", "2"] : ["2", "1"]
        const a = await reserve(first),
            b = await reserve(second)
        preview.mockClear()
        // A luz alcança 140 px: em 401 ela não toca mais a área confirmada.
        move(first, a, 401, 1)
        await vi.waitFor(() => expect(preview).toHaveBeenCalled())
        await new Promise((r) => setTimeout(r, 100))
        // A outra luz ainda ilumina o mesmo ponto: nada muda na tela.
        expect(parts()).toEqual([])
        move(second, b, 401, 1)
        await vi.waitFor(() => expect(parts()).toHaveLength(1))
        // `d` vazio: toda a região iluminada ficou escura.
        expect(parts()[0].d).toBe("")
        expect(parts()[0].r.slice(0, 2)).toEqual([0, 0])
    } finally {
        overlapped = false
        restore()
    }
})
it.each([
    ["sem efeito", "sem o gesto"],
    ["com efeito", "com o gesto"],
])("libera o recorte descartado antes do recorte final, com a luz oculta %s", async (effect, kept) => {
    setFlagsFromString("--expose-gc")
    const gc: () => void = runInNewContext("gc")
    const refs: [string, WeakRef<object>][] = []
    const final = Promise.withResolvers<object>()
    let comparing = false
    preview.mockImplementation(async (view, _lights, _keys, _metrics, frame) => {
        const signature = effect === "com efeito" ? `${refs.length}` : "igual"
        if (!comparing || view !== playerView) return { signature, parts: {} }
        if (!frame) return final.promise
        const cut = { signature, parts: {} }
        refs.push([refs.length ? "sem o gesto" : "com o gesto", new WeakRef(cut)])
        return cut
    })
    try {
        const { reserve, move } = await torchRoom("both")
        const player = await reserve("2"),
            master = await reserve("1")
        move("2", player, 21, 1)
        await vi.waitFor(() => expect(preview).toHaveBeenCalled())
        await new Promise((r) => setTimeout(r, 30))
        comparing = true
        move("1", master, 31, 1)
        await vi.waitFor(() => expect(refs).toHaveLength(2))
        await vi.waitFor(() => {
            // O próprio mock guarda argumentos e resultados.
            preview.mockClear()
            gc()
            expect(refs.filter(([, ref]) => ref.deref()).map(([name]) => name)).toEqual([kept])
        })
    } finally {
        final.resolve({ signature: "[]", parts: {} })
        preview.mockImplementation(async (_view, lights) => ({ origins: lights.map((l) => l.origin.x) }))
    }
})
it("compara os recortes sem comprimir e reaproveita o escolhido quando a luz oculta não tem efeito", async () => {
    const restore = await realTiles()
    const run = vi.spyOn(visionPool(), "run")
    // Acesa, mas fraca demais para mudar algum pixel, e sempre dentro do alcance da tocha.
    overlapped = true
    hiddenReach = 0.25
    hiddenIntensity = 1e-9
    try {
        const { reserve, move } = await torchRoom("both")
        const lights = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "terrain-preview")
        const kinds = () => run.mock.calls.map(([task]) => task.kind)
        const settle = () => new Promise((r) => setTimeout(r, 100))
        const player = await reserve("2"),
            master = await reserve("1")
        run.mockClear()
        move("2", player, 61, 1)
        await vi.waitFor(() => expect(lights()).toHaveLength(1))
        expect(kinds()).toEqual(["preview", "encode"])
        run.mockClear()
        move("1", master, 31, 1)
        await settle()
        // Nada muda para o jogador: um recorte por composição comparada, sem terceiro recorte nem compressão.
        expect(kinds()).toEqual(["preview", "preview"])
        expect(lights()).toHaveLength(1)
        run.mockClear()
        move("2", player, 71, 2)
        await vi.waitFor(() => expect(lights()).toHaveLength(2))
        expect(kinds()).toEqual(["preview", "preview", "encode"])
        run.mockClear()
        // Tocha parada: a renovação reenvia o recorte já comprimido.
        move("2", player, 71, 3)
        await vi.waitFor(() => expect(lights()).toHaveLength(3))
        expect(kinds()).not.toContain("encode")
        expect(lights()[2][1].chunk).toBe(lights()[1][1].chunk)
    } finally {
        overlapped = false
        hiddenIntensity = 1
        hiddenReach = 2
        run.mockRestore()
        restore()
    }
})
it("renova a luz de um grupo oculto parado antes de ela expirar no cliente", async () => {
    let now = Date.now()
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
    try {
        const { reserve, move } = await torchRoom("hidden")
        const lights = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "terrain-preview")
        const session = await reserve("1")
        send.mockClear()
        move("1", session, 21, 1)
        await vi.waitFor(() => expect(lights()).toHaveLength(1))
        now += 500
        move("1", session, 21, 2)
        await new Promise((r) => setTimeout(r, 30))
        expect(lights()).toHaveLength(1)
        now += 500
        move("1", session, 21, 3)
        await vi.waitFor(() => expect(lights()).toHaveLength(2))
    } finally {
        clock.mockRestore()
    }
})
it.each(["saída", "expiração", "nova sessão", "expiração durante observação", "expiração com recorte em curso"])(
    "remove só a tocha provisória que perdeu o gesto por %s",
    async (reason) => {
        vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
        const { reserve, move, latest } = await torchRoom("pair")
        const a = await reserve("2"),
            b = await reserve("3")
        let now = Date.now()
        const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
        try {
            move("3", b, 32, 1)
            await vi.waitFor(() => expect(latest()).toBe('{"origins":[1,32]}'))
            now += 800
            move("2", a, 21, 1)
            await vi.waitFor(() => expect(latest()).toBe('{"origins":[21,32]}'))
            if (reason === "expiração durante observação" || reason === "expiração com recorte em curso") {
                const gate = Promise.withResolvers<void>()
                const crop = Promise.withResolvers<{ origins: number[] }>()
                now += 800
                if (reason === "expiração com recorte em curso") {
                    preview.mockReturnValueOnce(crop.promise)
                    await vi.advanceTimersByTimeAsync(1000)
                }
                reading.mockClear().mockReturnValueOnce(gate.promise)
                message("1", { type: "observe", member: "a".repeat(24) })
                try {
                    await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce())
                    crop.resolve({ origins: [21, 9] })
                    await vi.advanceTimersByTimeAsync(1000)
                    expect(latest()).toBe('{"origins":[21,32]}')
                } finally {
                    gate.resolve()
                }
                await vi.waitFor(() => expect(latest()).toBe('{"origins":[21,9]}'))
                return
            }
            if (reason === "saída") receive({ id: "3", type: "leave", payload: "" })
            if (reason === "nova sessão") await reserve("3", 2)
            if (reason !== "expiração") await vi.waitFor(() => expect(latest()).toBe('{"origins":[21,9]}'))
            now += 800
            move("2", a, 24, 2)
            await vi.waitFor(() => expect(latest()).toBe('{"origins":[24,9]}'))
        } finally {
            clock.mockRestore()
        }
    },
)
it("não entrega o ping rápido enquanto a primeira perspectiva está suspensa", async () => {
    await joined()
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.at(-1)![1].session
    await admit(scope, actor("novo"), 3, true)
    const gate = Promise.withResolvers<void>()
    reading.mockClear().mockReturnValueOnce(gate.promise)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce())
    message("1", { type: "frame", session, sequence: 1, value: { kind: "ping", at: { x: 10, y: 12 } } })
    gate.resolve()
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame" }))
    expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame" }))
})
it("entrega o nome de quem age no reservado, nos quadros e no cursor, igual para todos", async () => {
    await joined()
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID(), as: "c".repeat(24) })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved", name: "Lobo" })))
    const session = send.mock.calls.at(-1)![1].session
    message("1", { type: "frame", session, sequence: 1, value: { kind: "ping", at: { x: 10, y: 12 } } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame", name: "Lobo" })))
    message("2", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "reserved", name: "Lia" })))
    // O cursor sai com o nome do token do próprio pacote, já na primeira posição.
    message("2", { type: "cursor", point: { x: 1, y: 1 }, as: "d".repeat(24) })
    await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "cursor", point: { x: 1, y: 1 }, name: "Lobo" })),
    )
    // Ao trocar a seleção, o nome anterior não é reaproveitado: os pacotes pendentes se juntam no mais recente.
    let finish!: (name: string) => void
    acting.mockImplementationOnce(() => new Promise<string>((resolve) => (finish = resolve)))
    const cursors = () => send.mock.calls.filter(([peer, m]) => peer === "1" && m.type === "cursor").map(([, m]) => m)
    const before = cursors().length
    message("2", { type: "cursor", point: { x: 2, y: 2 }, as: "e".repeat(24) })
    message("2", { type: "cursor", point: { x: 3, y: 3 }, as: "e".repeat(24) })
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    await new Promise((r) => setTimeout(r, 10))
    expect(cursors()).toHaveLength(before)
    finish("Aria")
    await vi.waitFor(() => expect(cursors()).toHaveLength(before + 1))
    expect(cursors().at(-1)).toMatchObject({ point: { x: 3, y: 3 }, name: "Aria" })
})
it("descarta o cursor à espera do nome quando o mestre entra em Ver como", async () => {
    await Promise.all([admit(scope, actor("gm"), 1, true), admit(scope, actor("p"), 2, true)])
    for (const id of ["1", "2"]) receive({ id, type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "roster" })))
    let finish!: (name: string) => void
    acting.mockImplementationOnce(() => new Promise<string>((resolve) => (finish = resolve)))
    const cursors = () => send.mock.calls.filter(([peer, m]) => peer === "2" && m.type === "cursor")
    message("1", { type: "cursor", point: { x: 5, y: 5 }, as: "f".repeat(24) })
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    message("1", { type: "observe", member: "a".repeat(24) })
    await new Promise((r) => setTimeout(r, 20))
    finish("Lobo")
    await new Promise((r) => setTimeout(r, 20))
    expect(cursors()).toHaveLength(0)
})
it("devolve o identificador só na resposta ao pedido de combate, nunca na atualização espontânea", async () => {
    await joined()
    const states = (peer: string) => send.mock.calls.filter(([id, m]) => id === peer && m.type === "combat-state").map(([, m]) => m)
    const [requestId, repeated] = [crypto.randomUUID(), crypto.randomUUID()]
    message("1", { type: "combat-watch" })
    message("2", { type: "combat-watch", requestId })
    await vi.waitFor(() => expect(states("2")).toHaveLength(1))
    expect(states("2")[0]).toMatchObject({ requestId })
    expect(states("1")).toHaveLength(1)
    expect(states("1")[0]).not.toHaveProperty("requestId")
    projection.sequence++
    refreshCombat(scope.id)
    await vi.waitFor(() => expect(states("2")).toHaveLength(2))
    expect(states("2")[1]).not.toHaveProperty("requestId")
    // Mesmo com uma mudança ainda não distribuída, a confirmação vai só a quem pediu.
    projection.sequence++
    message("2", { type: "combat-watch", requestId: repeated })
    await vi.waitFor(() => expect(states("2")).toHaveLength(3))
    expect(states("2")[2]).toMatchObject({ requestId: repeated })
    expect(states("1")).toHaveLength(2)
})
it("recusa operações de combate e dados na perspectiva observada", async () => {
    await joined()
    const operation = crypto.randomUUID()
    message("1", { type: "observe", member: "a".repeat(24) })
    message("1", { type: "combat", operation, revision: 1, cmd: { action: "start" } })
    message("1", { type: "dice-roll", operation, mode: "normal", terms: [{ dice: "d20", quantity: 1 }], modifierParts: [] })
    message("1", { type: "sheet-roll", operation, mode: "normal", roll: "initiative", revision: 1, key: `character:${"a".repeat(24)}` })
    await vi.waitFor(() =>
        expect(send.mock.calls.filter(([, m]) => m.type === "dice-refused" && m.operation === operation)).toHaveLength(2),
    )
    expect(send).toHaveBeenCalledWith("1", { type: "combat-refused", operation })
    expect(commit).not.toHaveBeenCalled()
})
it("entrega cada lançamento aos dois, confirma repetição só ao autor e não escreve no Yjs", async () => {
    await joined()
    const before = encodeStateAsUpdate(doc)
    const packet = {
        type: "dice-roll",
        operation: crypto.randomUUID(),
        mode: "normal",
        terms: [{ dice: "d20", quantity: 1 }],
        modifierParts: [],
    }
    const entry = { result: { rollId: "a" } }
    commit
        .mockResolvedValueOnce({ entry })
        .mockResolvedValueOnce({ entry: { result: { rollId: "b" } } })
        .mockResolvedValueOnce({ entry, repeated: true })
    message("1", packet)
    message("2", { ...packet, operation: crypto.randomUUID() })
    message("1", packet)
    await vi.waitFor(() => expect(send.mock.calls.filter(([, m]) => m.type === "dice-ack")).toHaveLength(3))
    for (const peer of ["1", "2"])
        expect(send.mock.calls.filter(([id, m]) => id === peer && m.type === "dice-result").map(([, m]) => m.entry.result.rollId)).toEqual([
            "a",
            "b",
        ])
    expect(encodeStateAsUpdate(doc)).toEqual(before)
})
const d20 = () => ({ type: "dice-roll", operation: crypto.randomUUID(), mode: "normal", terms: [{ dice: "d20", quantity: 1 }], modifierParts: [] })
/** Mestre (1), jogador "p" (2), jogador "novo" (3) e a segunda aba de "p" (4). */
async function fullTable() {
    await joined()
    await Promise.all([admit(scope, actor("novo"), 3, true), admit(scope, actor("p"), 4, true)])
    for (const id of ["3", "4"]) receive({ id, type: "join", payload: "" })
    for (const id of ["3", "4"]) await vi.waitFor(() => expect(send).toHaveBeenCalledWith(id, expect.objectContaining({ type: "roster" })))
    await vi.waitFor(() => expect(send.mock.calls.filter(([, m]) => m.type === "roster" && m.members?.length === 4).length).toBeGreaterThanOrEqual(4))
    send.mockClear()
}
const received = (type: string) => send.mock.calls.filter(([, m]) => m.type === type).map(([id]) => id)
const answered = (operation: string) => vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ operation })))
it.each([
    ["secreta do mestre", "1", { visibility: "secret" }, ["1"]],
    ["privada do mestre com p", "1", { visibility: "private", readers: ["p"] }, ["1", "2", "4"]],
    ["privada de novo", "3", { visibility: "private", readers: ["novo"] }, ["1", "3"]],
    ["pública", "2", { visibility: "public" }, ["1", "2", "3", "4"]],
    ["de visibilidade desconhecida", "2", { visibility: "outra" }, ["1"]],
])("entrega a rolagem %s só a quem pode ler; os demais recebem zero mensagens", async (_, author, access, readers) => {
    await fullTable()
    const before = encodeStateAsUpdate(doc)
    commit.mockResolvedValueOnce({ entry: { result: { rollId: "a" } }, repeated: false, ...access })
    const packet = d20()
    message(author, packet)
    await answered(packet.operation)
    expect(received("dice-result").sort()).toEqual(readers)
    expect(received("dice-ack")).toEqual([author])
    expect([...new Set(send.mock.calls.map(([id]) => id))].sort()).toEqual([...new Set([...readers, author])].sort())
    const ack = send.mock.calls.find(([, m]) => m.type === "dice-ack")![1]
    expect("entry" in ack).toBe(readers.includes(author))
    expect(encodeStateAsUpdate(doc)).toEqual(before)
})
it("a reentrada informa só a última rolagem que a pessoa pode ler", async () => {
    rollPosition.mockImplementation(async (_, { owner }) => (owner ? 900 : 300))
    try {
        await Promise.all([admit(scope, actor("gm"), 1, false), admit(scope, actor("p"), 2, true)])
        for (const id of ["1", "2"]) receive({ id, type: "join", payload: "" })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "roster", diceSince: 300 })))
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "roster", diceSince: 900 })))
        expect(send.mock.calls.some(([id, m]) => id === "2" && m.diceSince === 900)).toBe(false)
    } finally {
        rollPosition.mockImplementation(async () => 1)
    }
})
it("cada pessoa recebe a rolagem com a posição dela, e a ordem interna nunca sai", async () => {
    await fullTable()
    const position = { gm: 40, p: 12, novo: 7 } as Record<string, number>
    rollPosition.mockImplementation(async (_, { memberId }, order) => (order === 987654321 ? position[memberId] : 1))
    try {
        commit.mockResolvedValueOnce({ entry: { result: { rollId: "a" } }, order: 987654321, repeated: false, visibility: "public" })
        const packet = d20()
        message("2", packet)
        await answered(packet.operation)
        const got = send.mock.calls.filter(([, m]) => m.type === "dice-result").map(([id, m]) => [id, m.entry.sequence]).sort()
        expect(got).toEqual([["1", 40], ["2", 12], ["3", 7], ["4", 12]])
        expect(send.mock.calls.find(([, m]) => m.type === "dice-ack")![1].entry.sequence).toBe(12)
        expect(JSON.stringify(send.mock.calls)).not.toContain("987654321")
    } finally {
        rollPosition.mockImplementation(async () => 1)
    }
})
it("em Ver como, numera só as rolagens que entrega; a outra aba do mestre mantém a própria contagem", async () => {
    await joined()
    await admit(scope, actor("gm"), 5, true)
    receive({ id: "5", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("5", expect.objectContaining({ type: "roster" })))
    // Mesma regra do banco: a posição conta as rolagens que o leitor informado pode ver.
    const saved: string[] = []
    rollPosition.mockImplementation(async (_, { owner }, order = Infinity) => saved.filter((v, i) => i < order && (owner || v === "public")).length)
    const play = async (peer: string, visibility: string) => {
        const order = saved.push(visibility)
        commit.mockResolvedValueOnce({ entry: { result: { rollId: `r${order}` } }, order, repeated: false, visibility })
        const packet = d20()
        message(peer, packet)
        await answered(packet.operation)
    }
    const results = (peer: string) =>
        send.mock.calls.filter(([id, m]) => id === peer && m.type === "dice-result").map(([, m]) => [m.entry.result.rollId, m.entry.sequence, m.as])
    const member = "a".repeat(24)
    try {
        send.mockClear()
        message("5", { type: "observe", member })
        await play("2", "public")
        await play("1", "secret")
        await play("2", "public")
        expect(results("5")).toEqual([["r1", 1, member], ["r3", 2, member]])
        expect(results("2")).toEqual([["r1", 1, undefined], ["r3", 2, undefined]])
        expect(results("1")).toEqual([["r1", 1, undefined], ["r2", 2, undefined], ["r3", 3, undefined]])
        // De volta à própria visão, a aba retoma a contagem do mestre.
        message("5", { type: "observe" })
        await play("1", "secret")
        expect(results("5").at(-1)).toEqual(["r4", 4, undefined])
    } finally {
        rollPosition.mockImplementation(async () => 1)
    }
})
it("fechar a confirmação numa aba atualiza a outra e não alcança os demais jogadores", async () => {
    await fullTable()
    const check = "c".repeat(24)
    checks.checkViews.mockResolvedValue(() => [{ id: check }])
    checks.dismissCheck.mockResolvedValueOnce({ campaignId: "table", check, members: ["p"] })
    const packet = { type: "check-dismiss", operation: crypto.randomUUID(), check, target: crypto.randomUUID() }
    message("2", packet)
    await answered(packet.operation)
    expect(received("check-ack")).toEqual(["2"])
    expect(received("check-state")).toEqual(expect.arrayContaining(["2", "4"]))
    expect(send.mock.calls.some(([id]) => id === "3")).toBe(false)
})
it("não avisa os demais quando a rolagem de ficha não é pública", async () => {
    await fullTable()
    commit.mockResolvedValueOnce({ entry: { result: { rollId: "a" } }, repeated: false, visibility: "secret" })
    const operation = crypto.randomUUID()
    message("1", { type: "sheet-roll", operation, mode: "normal", roll: "ability", choice: "strength", revision: 1, key: `npc:${"a".repeat(24)}`, to: { visibility: "secret" } })
    await answered(operation)
    expect(new Set(send.mock.calls.map(([id]) => id))).toEqual(new Set(["1"]))
})
it("não entrega a rolagem privada a quem perde a permissão entre a gravação e a entrega", async () => {
    await fullTable()
    commit.mockImplementationOnce(async () => {
        vi.mocked(requirePermissions).mockImplementation((access) => {
            if (access.userId === "p") throw Error("revogado")
        })
        return { entry: { result: { rollId: "a" } }, repeated: false, visibility: "private", readers: ["p"] }
    })
    try {
        const packet = { ...d20(), to: { visibility: "private", member: "a".repeat(24) } }
        message("1", packet)
        await answered(packet.operation)
        expect(received("dice-result")).toEqual(["1"])
        await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("4"))
    } finally {
        vi.mocked(requirePermissions).mockReset()
    }
})
it("durante o Ver como, o mestre recebe só as públicas e não rola nem pede testes", async () => {
    await fullTable()
    message("1", { type: "observe", member: "a".repeat(24) })
    const check = "c".repeat(24),
        refused = [crypto.randomUUID(), crypto.randomUUID()]
    message("1", { type: "check-cancel", operation: refused[0], check })
    message("1", { type: "check-roll", operation: refused[1], check })
    for (const operation of refused) await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", { type: "check-refused", operation }))
    expect(checks.cancelCheck).not.toHaveBeenCalled()
    send.mockClear()
    commit
        .mockResolvedValueOnce({ entry: { result: { rollId: "privada" } }, repeated: false, visibility: "private", readers: ["p"] })
        .mockResolvedValueOnce({ entry: { result: { rollId: "publica" } }, repeated: false, visibility: "public" })
    const last = d20()
    message("2", d20())
    message("2", last)
    await answered(last.operation)
    const seen = send.mock.calls.filter(([id, m]) => id === "1" && m.type === "dice-result").map(([, m]) => m.entry.result.rollId)
    expect(seen).toEqual(["publica"])
})
it("entrega cada pedido de teste só ao mestre e aos jogadores chamados, cada um com a própria visão", async () => {
    await fullTable()
    const check = "c".repeat(24)
    const view = (reader: { memberId: string; owner: boolean }) => [{ id: check, for: reader.owner ? "mestre" : reader.memberId }]
    checks.checkViews.mockResolvedValue(view)
    const change = { campaignId: "table", check, members: ["p"] }
    const states = () => send.mock.calls.filter(([, m]) => m.type === "check-state").map(([id, m]) => [id, m.check.for]).sort()
    checks.openCheck.mockResolvedValueOnce(change)
    const open = { type: "check-open", operation: crypto.randomUUID(), characters: ["d".repeat(24)], kind: "skill", choice: "Percepção", mode: "normal", modifierParts: [], visibility: "secret", dc: 15 }
    message("1", open)
    await answered(open.operation)
    expect(states()).toEqual([["1", "mestre"], ["2", "p"], ["4", "p"]])
    expect(received("check-ack")).toEqual(["1"])
    expect(send.mock.calls.some(([id]) => id === "3")).toBe(false)
    send.mockClear()
    // Teste às cegas: quem rolou recebe a confirmação e nenhum resultado, em nenhuma das abas.
    commit.mockResolvedValueOnce({ entry: { result: { rollId: "cega", total: 987 } }, repeated: false, visibility: "secret" })
    const answer = { type: "check-roll", operation: crypto.randomUUID(), check }
    message("2", answer)
    await answered(answer.operation)
    expect(received("dice-result")).toEqual(["1"])
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id !== "1"))).not.toContain("987")
    expect(states()).toEqual([["1", "mestre"], ["2", "p"], ["4", "p"]])
    expect(send.mock.calls.some(([id]) => id === "3")).toBe(false)
})
it("a recusa de um teste volta só ao remetente e não derruba a sala", async () => {
    await fullTable()
    const { DomainError } = await import("@/lib/api/route")
    commit.mockRejectedValueOnce(new DomainError(409, "O pedido mudou."))
    const operation = crypto.randomUUID()
    message("2", { type: "check-roll", operation, check: "c".repeat(24) })
    await answered(operation)
    expect(send.mock.calls).toEqual([["2", { type: "check-refused", operation }]])
})
it("omite o resultado de quem perdeu o acesso durante o commit e rejeita pacotes adulterados", async () => {
    await joined()
    const packet = {
        type: "dice-roll",
        operation: crypto.randomUUID(),
        mode: "normal",
        terms: [{ dice: "d4", quantity: 1 }],
        modifierParts: [],
    }
    commit.mockImplementationOnce(async () => {
        vi.mocked(requirePermissions).mockImplementation((access) => {
            if (access.userId === "p") throw Error("revogado")
        })
        return { entry: { result: { rollId: "x" } } }
    })
    try {
        message("1", { ...packet, extra: "x".repeat(66000) })
        message("1", packet)
        await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("2"))
        expect(send).not.toHaveBeenCalledWith("2", expect.objectContaining({ type: "dice-result" }))
        message("1", { ...packet, total: 99 })
        await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("1"))
        expect(commit).toHaveBeenCalledOnce()
    } finally {
        vi.mocked(requirePermissions).mockReset()
    }
})
it("protege o segredo nos lotes do quadro, bloqueia prévia atravessando parede e mantém o Yjs limpo", async () => {
    geometry = corridor(false, true)
    vi.mocked(readBarrierGeometry).mockResolvedValue({ graph: geometry, stamp: "opaque", segments: resolveBlockingSegments(geometry) })
    await joined()
    const before = encodeStateAsUpdate(doc),
        secret = geometry.doors[0].id
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "1"))).toContain(secret)
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "2"))).not.toContain(secret)
    message("2", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.at(-1)![1].session
    message("2", {
        type: "frame",
        session,
        sequence: 1,
        value: {
            action: "move",
            free: true,
            stamp: "opaque",
            targets: [{ id: "a".repeat(24), revision: 1 }],
            path: [{ x: 60, y: 0 }],
            position: { x: 71, y: 2 },
        },
    })
    await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "obstructed", count: 1, delta: { x: 60, y: 0 } })),
    )
    expect(send).not.toHaveBeenCalledWith("1", expect.objectContaining({ type: "frame" }))
    expect(encodeStateAsUpdate(doc)).toEqual(before)
    expect(readBarrierGeometry).toHaveBeenCalledOnce()
})
async function corridorGesture() {
    geometry = corridor(false, true)
    vi.mocked(readBarrierGeometry).mockResolvedValue({ graph: geometry, stamp: "opaque", segments: resolveBlockingSegments(geometry) })
    await joined()
    message("2", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.at(-1)![1].session
    let now = Date.now(),
        sequence = 0
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
    const step = async (path: number[], from?: number, wait = 50) => {
        now += wait
        const seq = ++sequence
        const x = path.at(-1) ?? 0
        message("2", {
            type: "frame",
            session,
            sequence: seq,
            ...(from === undefined ? {} : { from }),
            value: {
                action: "move",
                free: true,
                stamp: "opaque",
                targets: [{ id: "a".repeat(24), revision: 1 }],
                path: path.map((x) => ({ x, y: 0 })),
                position: { x: x + 1, y: 2 },
            },
        })
        const answer = () => send.mock.calls.find(([id, m]) => id === "2" && m.sequence === seq && m.session === session)?.[1]
        for (let i = 0; i < 20 && !answer(); i++) await new Promise((r) => setTimeout(r, 10))
        return answer()
    }
    return { step, clock }
}
it("valida só o trecho novo a partir do último ponto aceito e responde com contagem absoluta", async () => {
    const { step, clock } = await corridorGesture()
    try {
        const call = () => vi.mocked(validPrefix).mock.calls.at(-1)!
        expect(await step([10, 20, 30])).toMatchObject({ type: "allowed", count: 3, delta: { x: 30, y: 0 } })
        expect(call()[1]).toHaveLength(4)
        expect(call()[4]).toEqual({ x: 0, y: 0 })
        // Segundo quadro: só o ponto novo e o destino, partindo da ponta validada.
        expect(await step([40], 3)).toMatchObject({ type: "allowed", count: 4 })
        expect(call()[1]).toEqual([
            { x: 40, y: 0 },
            { x: 40, y: 0 },
        ])
        expect(call()[4]).toEqual({ x: 30, y: 0 })
        // Resposta em trânsito: o trecho repetido é descartado depois de conferir a emenda.
        expect(await step([30, 40, 50], 2)).toMatchObject({ type: "allowed", count: 5 })
        expect(call()[1]).toEqual([
            { x: 50, y: 0 },
            { x: 50, y: 0 },
        ])
        expect(call()[4]).toEqual({ x: 40, y: 0 })
        // Quadro barrado pela taxa não responde nem abre buraco: o seguinte reenvia desde o aceito.
        const calls = vi.mocked(validPrefix).mock.calls.length
        expect(await step([55], 5, 0)).toBeUndefined()
        expect(vi.mocked(validPrefix).mock.calls).toHaveLength(calls)
        // Emenda divergente: recusa sem andar.
        expect(await step([99, 60], 3)).toMatchObject({ type: "obstructed", count: 5, delta: { x: 50, y: 0 } })
        // Quadro além do teto de 900 pontos.
        expect(await step(Array.from({ length: 896 }, (_, i) => 50 + i / 100), 5)).toMatchObject({ type: "obstructed", count: 5 })
        // Colisão no trecho novo: avança até o último ponto livre, em contagem absoluta.
        expect(await step([55, 60, 80], 5)).toMatchObject({ type: "obstructed", count: 7, delta: { x: 60, y: 0 } })
        expect(call()[4]).toEqual({ x: 50, y: 0 })
        expect(await step([60, 50, 30], 6)).toMatchObject({ type: "allowed", count: 9, delta: { x: 30, y: 0 } })
        // Quadro de um caminho à frente do que a sala conhece é ignorado.
        expect(await step([10], 12)).toBeUndefined()
        // Cliente antigo (caminho inteiro, sem `from`) continua funcionando.
        expect(await step([10, 20, 30, 40, 50, 55, 60, 50, 30, 20])).toMatchObject({ type: "allowed", count: 10 })
        expect(call()[4]).toEqual({ x: 30, y: 0 })
    } finally {
        clock.mockRestore()
    }
})
it("responde aos quadros de movimento enquanto a reconstrução de quem entra espera os recortes", async () => {
    const { step, clock } = await corridorGesture()
    const pending = Promise.withResolvers<Record<string, string>>()
    rasterize.mockImplementation(() => pending.promise)
    try {
        await admit(scope, actor("novo"), 3, true)
        receive({ id: "3", type: "join", payload: "" })
        await vi.waitFor(() => expect(rasterize).toHaveBeenCalled())
        expect(await step([10, 20])).toMatchObject({ type: "allowed", count: 2 })
        expect(await step([30], 2)).toMatchObject({ type: "allowed", count: 3 })
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" }))
        pending.resolve({})
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    } finally {
        clock.mockRestore()
        rasterize.mockReset().mockImplementation(async () => ({}))
    }
})
it("responde a um segundo arraste enquanto a reconstrução de uma soltura espera os recortes", async () => {
    const { clock } = await corridorGesture()
    const pending = Promise.withResolvers<Record<string, string>>()
    observerMoves = true
    try {
        message("2", { type: "reserve", order: 2, requestId: crypto.randomUUID() })
        await vi.waitFor(() => expect(send.mock.calls.filter(([id, m]) => id === "2" && m.type === "reserved")).toHaveLength(2))
        const session = send.mock.calls.filter(([id, m]) => id === "2" && m.type === "reserved").at(-1)![1].session
        rasterize.mockClear().mockImplementation(() => pending.promise)
        const operation = crypto.randomUUID()
        // O mestre solta um token: a soltura reconstrói a visão do jogador e os recortes ficam pendurados.
        message("1", {
            type: "command",
            kind: "tokens",
            operation,
            cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: "a".repeat(24), revision: 1 }] },
        })
        await vi.waitFor(() => expect(rasterize).toHaveBeenCalled())
        // Outro comando chega e espera na fila atrás da reconstrução: ele ainda não mudou nada e não segura os quadros.
        const queued = crypto.randomUUID()
        message("1", {
            type: "command",
            kind: "tokens",
            operation: queued,
            cmd: { action: "move", free: true, position: { x: 25, y: 5 }, targets: [{ id: "a".repeat(24), revision: 2 }] },
        })
        message("2", {
            type: "frame",
            session,
            sequence: 1,
            value: {
                action: "move",
                free: true,
                stamp: "opaque",
                targets: [{ id: "a".repeat(24), revision: 2 }],
                path: [{ x: 10, y: 0 }],
                position: { x: 31, y: 5 },
            },
        })
        // O quadro valida pela revisão nova já aplicada, sem esperar os recortes nem o fim do comando.
        await vi.waitFor(() =>
            expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "allowed", session, sequence: 1, count: 1 })),
        )
        expect(send).not.toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation }))
        pending.resolve({})
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation: queued })))
    } finally {
        clock.mockRestore()
        rasterize.mockReset().mockImplementation(async () => ({}))
    }
})
it("não repassa gestos pela perspectiva nova a quem perdeu o acesso enquanto os recortes estão pendentes", async () => {
    reveal = true
    observerMoves = true
    await joined()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.filter(([id, m]) => id === "1" && m.type === "reserved").at(-1)![1].session
    const pending = Promise.withResolvers<Record<string, string>>()
    rasterize.mockClear().mockImplementation(() => pending.promise)
    // A sessão de "novo" é revogada depois da entrada: a checagem em cache ainda o aceitaria e a nova ainda não respondeu.
    const revoked = Promise.withResolvers<number>()
    vi.mocked(currentSessionVersion).mockImplementation(async (userId) => (userId === "novo" ? revoked.promise : 1))
    try {
        // A soltura torna o token "b" visível na perspectiva nova; os recortes ficam pendurados.
        message("1", {
            type: "command",
            kind: "tokens",
            operation: crypto.randomUUID(),
            cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: "a".repeat(24), revision: 1 }] },
        })
        await vi.waitFor(() => expect(rasterize).toHaveBeenCalled())
        message("1", {
            type: "frame",
            session,
            sequence: 1,
            value: { action: "move", free: true, targets: [{ id: "b".repeat(24), revision: 1 }], position: { x: 10, y: 10 } },
        })
        // Quem ainda tem acesso recebe o gesto pela perspectiva nova; quem perdeu, nada.
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame", member: "gm" })))
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame" }))
        expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "3"))).not.toContain("b".repeat(24))
        // O token "a", que "novo" já via, volta a ser arrastado com a revisão nova perto da posição anterior:
        // a posição e a revisão novas também não chegam enquanto a revalidação está pendente.
        const toPlayer = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "frame").length
        const before = toPlayer()
        await new Promise((r) => setTimeout(r, 60))
        message("1", {
            type: "frame",
            session,
            sequence: 2,
            value: { action: "move", free: true, targets: [{ id: "a".repeat(24), revision: 2 }], position: { x: 2, y: 2 } },
        })
        await vi.waitFor(() => expect(toPlayer()).toBeGreaterThan(before))
        expect(send.mock.calls.filter(([id, m]) => id === "2" && m.type === "frame").at(-1)![1].items).toEqual([
            expect.objectContaining({ id: "a".repeat(24), revision: 2 }),
        ])
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame" }))
        // A revalidação recusa: nada da perspectiva nova chega a "novo", nem depois dos recortes.
        revoked.resolve(2)
        pending.resolve({})
        await new Promise((r) => setTimeout(r, 50))
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame" }))
        expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "3"))).not.toContain("b".repeat(24))
    } finally {
        pending.resolve({})
        vi.mocked(currentSessionVersion).mockImplementation(async () => 1)
        rasterize.mockReset().mockImplementation(async () => ({}))
    }
})
it("entrega após a revalidação o cancelamento de um gesto já exibido, mesmo sem lote novo", async () => {
    await joined()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.filter(([id, m]) => id === "1" && m.type === "reserved").at(-1)![1].session
    message("1", {
        type: "frame",
        session,
        sequence: 1,
        value: { action: "move", free: true, targets: [{ id: "a".repeat(24), revision: 1 }], position: { x: 2, y: 2 } },
    })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame", session, items: [expect.anything()] })))
    const ends = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "frame" && m.session === session && !m.items)
    // Um comando espacial independente abre a revalidação do jogador; a checagem dele fica pendente.
    // Ele grava só um token fora da visão do jogador: o quadro projetado a ele fica idêntico.
    unseenMove = true
    const approved = Promise.withResolvers<number>()
    vi.mocked(currentSessionVersion).mockClear().mockImplementation(async (userId) => (userId === "p" ? approved.promise : 1))
    rasterize.mockClear()
    const operation = crypto.randomUUID()
    const sentToPlayer = send.mock.calls.filter(([id]) => id === "2").length
    try {
        message("3", {
            type: "command",
            kind: "tokens",
            operation,
            cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: "a".repeat(24), revision: 1 }] },
        })
        await vi.waitFor(() => expect(currentSessionVersion).toHaveBeenCalledWith("p"))
        // O mestre cancela o arraste durante a revalidação: o encerramento espera a aprovação.
        message("1", { type: "cancel", session, sequence: 2 })
        await new Promise((r) => setTimeout(r, 50))
        expect(ends()).toHaveLength(0)
        approved.resolve(1)
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "ack", operation })))
        // A reconstrução não enviou lote nem perspectiva: só o encerramento da sessão cancelada chegou.
        expect(rasterize).not.toHaveBeenCalled()
        expect(send.mock.calls.filter(([id]) => id === "2").slice(sentToPlayer)).toEqual([
            ["2", { type: "frame", member: "gm", session, sequence: 2 }],
        ])
        expect(ends()).toHaveLength(1)
    } finally {
        approved.resolve(1)
        vi.mocked(currentSessionVersion).mockImplementation(async () => 1)
    }
})
async function reserved(id: string) {
    const requestId = crypto.randomUUID()
    message(id, { type: "reserve", order: 1, requestId })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(id, expect.objectContaining({ type: "reserved", requestId })))
    return send.mock.calls.find(([, m]) => m.requestId === requestId)![1].session as string
}
const transformOf = (id: string, revision = 1) => ({
    action: "transform",
    target: { id: id.repeat(24), revision },
    position: { x: 2, y: 2 },
    size: { width: 2, height: 2 },
    rotation: 45,
})
it("repassa a prévia de tamanho e ângulo do mestre só a quem vê o token, sem prévia de luz", async () => {
    await joined()
    const session = await reserved("1")
    const frames = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "frame")
    // Os quadros de um gesto têm intervalo mínimo de 40 ms na sala.
    const pause = () => new Promise((r) => setTimeout(r, 50))
    message("1", { type: "frame", session, sequence: 1, value: transformOf("b") })
    await pause()
    message("1", { type: "frame", session, sequence: 2, value: transformOf("a", 7) })
    await pause()
    expect(frames()).toHaveLength(0)
    message("1", { type: "frame", session, sequence: 3, value: transformOf("a") })
    await vi.waitFor(() => expect(frames()).toHaveLength(1))
    expect(frames()[0][1]).toEqual(
        expect.objectContaining({
            member: "gm",
            session,
            sequence: 3,
            items: [{ id: "a".repeat(24), revision: 1, position: { x: 2, y: 2 }, size: { width: 2, height: 2 }, rotation: 45 }],
        }),
    )
    expect(send).not.toHaveBeenCalledWith("2", expect.objectContaining({ type: "terrain-preview" }))
})
it("não repassa a prévia de tamanho e ângulo enviada por jogador", async () => {
    await joined()
    const session = await reserved("2")
    message("2", { type: "frame", session, sequence: 1, value: transformOf("a") })
    await new Promise((r) => setTimeout(r, 50))
    expect(send).not.toHaveBeenCalledWith("1", expect.objectContaining({ type: "frame" }))
})
it("o encerramento da prévia de tamanho espera o commit do edit da soltura", async () => {
    await joined()
    const session = await reserved("1")
    message("1", { type: "frame", session, sequence: 1, value: transformOf("a") })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "frame", session, items: [expect.anything()] })))
    editing = Promise.withResolvers<void>()
    const operation = crypto.randomUUID()
    const ends = () => send.mock.calls.filter(([id, m]) => id === "2" && m.type === "frame" && m.session === session && !m.items)
    message("1", {
        type: "command",
        kind: "tokens",
        operation,
        cmd: { action: "edit", targets: [{ id: "a".repeat(24), revision: 1 }], patch: { size: { width: 2, height: 2 }, position: { x: 2, y: 2 } } },
    })
    message("1", { type: "cancel", session, sequence: 2 })
    await new Promise((r) => setTimeout(r, 50))
    expect(ends()).toHaveLength(0)
    editing.resolve()
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    const ack = send.mock.calls.findIndex(([id, m]) => id === "1" && m.type === "ack" && m.operation === operation)
    await vi.waitFor(() => expect(ends()).toHaveLength(1))
    expect(send.mock.calls.indexOf(ends()[0])).toBeGreaterThan(ack)
})
it("conta no log todos os blocos do lote completo na troca de perspectiva", async () => {
    rasterize.mockImplementation(async () => ({ "0:0": "x", "1:0": "y" }))
    try {
        await joined()
        const rebuilt = async (member: string) => {
            logged.mockClear()
            message("1", { type: "observe", member: member.padStart(24, "0") })
            await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.anything(), "campaign.vision.rebuild"))
            return logged.mock.calls.find(([, msg]) => msg === "campaign.vision.rebuild")![0]
        }
        expect((await rebuilt("a")).tiles).toBe(2)
        // Outro jogador com os mesmos fragmentos: o lote reenvia todos os blocos e o log conta todos.
        const line = await rebuilt("b")
        expect(send.mock.calls.filter(([id, m]) => id === "1" && m.type === "perspective").length).toBeGreaterThan(0)
        expect(line.tiles).toBe(2)
    } finally {
        rasterize.mockReset().mockImplementation(async () => ({}))
    }
})
it.each(["em cálculo", "com falha"])("repassa o movimento validado mesmo com a luz da prévia %s", async (mode) => {
    torches = "dark"
    const { step, clock } = await corridorGesture()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    preview.mockImplementation(() => (mode === "com falha" ? Promise.reject(Error("worker")) : new Promise(() => {})))
    try {
        expect(await step([10])).toMatchObject({ type: "allowed", count: 1 })
        await vi.waitFor(() => expect(preview).toHaveBeenCalled())
        expect(await step([20], 1)).toMatchObject({ type: "allowed", count: 2 })
        expect(await step([30], 2)).toMatchObject({ type: "allowed", count: 3 })
        const frames = send.mock.calls.filter(([id, m]) => id === "1" && m.type === "frame")
        expect(frames.at(-1)?.[1].items[0].position).toEqual({ x: 31, y: 2 })
        // A prévia que falha só é descartada: a sala continua aberta.
        expect(close).toBeTypeOf("function")
        expect(revoke).not.toHaveBeenCalled()
        if (mode === "com falha")
            await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.anything(), "campaign.vision.light-failed"))
    } finally {
        clock.mockRestore()
        preview.mockReset().mockImplementation(async (_view: Perspective, lights: Perspective["lights"]) => ({
            origins: lights.map((l) => l.origin.x),
        }))
    }
})
it("esconde e devolve as portas ao jogador conectado quando o mestre alterna a operação pelos jogadores (DND-119)", async () => {
    geometry = corridor()
    vi.mocked(readBarrierGeometry).mockImplementation(async () => ({
        graph: geometry!,
        stamp: "opaque",
        segments: resolveBlockingSegments(geometry!),
    }))
    const door = geometry.doors[0].id,
        toPlayer = () => JSON.stringify(send.mock.calls.filter(([id]) => id === "2"))
    await joined()
    expect(toPlayer()).toContain(door)
    for (const enabled of [false, true]) {
        geometry = { ...geometry, enabled }
        send.mockClear()
        const operation = crypto.randomUUID()
        message("1", { type: "command", kind: "barriers", operation, cmd: { action: "replace", stamp: "opaque", graph: geometry } })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
        // O jogador recebe um quadro novo na mesma conexão, sem recarregar.
        expect(toPlayer()).toContain("opaque")
        if (enabled) expect(toPlayer()).toContain(door)
        else expect(toPlayer()).not.toContain(door)
        expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "1"))).toContain(door)
    }
})
it("entrega a cena de luz ao jogador na entrada e, ao abrir a porta, reenvia só as paredes", async () => {
    geometry = corridor(false, true)
    vi.mocked(readBarrierGeometry).mockImplementation(async () => ({ graph: geometry!, stamp: "opaque", segments: resolveBlockingSegments(geometry!) }))
    const vision = (id: string) =>
        JSON.parse(
            send.mock.calls
                .filter(([peer, m]) => peer === id && m.type === "perspective")
                .map(([, m]) => m.chunk)
                .join(""),
        ).board.vision
    await joined()
    const first = vision("2")
    expect(first.walls).toHaveLength(resolveBlockingSegments(geometry).length)
    expect(first.scene.sources).toEqual([
        expect.objectContaining({ key: expect.stringMatching(/^[0-9a-f-]{36}$/), id: "a".repeat(24), sight: expect.anything() }),
    ])
    // O mestre calcula com o próprio quadro: não recebe a cena do jogador.
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "1"))).not.toContain('\\"scene\\"')
    geometry = { ...geometry, doors: geometry.doors.map((d) => ({ ...d, open: true })) }
    send.mockClear()
    const operation = crypto.randomUUID()
    message("1", { type: "command", kind: "barriers", operation, cmd: { action: "replace", stamp: "opaque", graph: geometry } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    const second = vision("2")
    expect(second.walls).not.toEqual(first.walls)
    expect(second).not.toHaveProperty("scene")
})
it("retira o adversário sem enviar cobertura se o terreno continua autorizado", async () => {
    enemy = true
    await joined()
    send.mockClear()
    message("1", {
        type: "command",
        kind: "tokens",
        operation: crypto.randomUUID(),
        cmd: { action: "move", free: true, position: { x: 210, y: 5 }, targets: [{ id: "b".repeat(24), revision: 1 }] },
    })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "perspective" })))
    const parts = send.mock.calls.filter(([id, m]) => id === "2" && m.type === "perspective")
    expect(JSON.parse(parts.map(([, m]) => m.chunk).join("")).revoked).toEqual(["b".repeat(24)])
    expect(send).not.toHaveBeenCalledWith("2", expect.objectContaining({ type: "cover" }))
})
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
        name: "Lia",
        operation,
        session,
        sequence: 2,
        visual: {
            kind: "measure",
            points,
            options: initialOptions,
            style: { color: shape!.color, stroke: shape!.stroke, opacity: shape!.opacity },
        },
    })
    const observer = new Doc()
    const packet = JSON.parse(send.mock.calls.filter(([id, m]) => id === "1" && m.type === "perspective").at(-1)![1].chunk)
    applyUpdate(observer, Buffer.from(packet.document, "base64"))
    expect(packet.operation).toBe(operation)
    expect(doc.getMap("drawings").size).toBe(0)
    expect(send).toHaveBeenCalledWith("2", { type: "history", cursor: { sequence: 2, undo: operation } })
    expect(send).not.toHaveBeenCalledWith("1", expect.objectContaining({ type: "history" }))
    expect(observer.getMap("drawings").get("d")).toMatchObject({ shape, author: "p" })
    expect(reading).toHaveBeenCalledTimes(2)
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
    const observer = new Doc()
    const packet = JSON.parse(send.mock.calls.filter(([id, m]) => id === "1" && m.type === "perspective").at(-1)![1].chunk)
    applyUpdate(observer, Buffer.from(packet.document, "base64"))
    expect(observer.getMap("drawings").get("d")).toMatchObject({ id: "d", author: "p", shape: { text: "Mapa" } })
    observer.destroy()
    expect(doc.getMap("drawings").size).toBe(0)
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
