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
import { EngineFailure, type EngineCore } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../vtt-engine/fake-wasm"
// Sem o binário a sala responde no clássico. O caso que pede o Rust liga um núcleo que conta as consultas.
const loadCore = vi.hoisted(() => vi.fn<() => Promise<EngineCore>>())
vi.mock("@/features/vtt-engine/server/wasm-loader", () => ({ loadServerCore: loadCore }))
const rustPrefix = vi.fn<(...n: number[]) => number>()
function rustRoom() {
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    rustPrefix.mockImplementation(base.meridiano_collision_prefix)
    loadCore.mockImplementation(async () => createWasmCore({ ...base, meridiano_collision_prefix: rustPrefix } as unknown as WebAssembly.Exports))
}
let geometry: ReturnType<typeof corridor> | undefined
let campaignRevision = 1
let moved = false
// Com a soltura, o observador projetado também anda: a perspectiva muda e o jogador recebe um quadro novo.
let observerMoves = false
// Com a soltura, o token "b" entra na visão de todos os jogadores.
let reveal = false
// O movimento gravado afeta só um token fora da visão: o quadro projetado aos jogadores não muda.
let unseenMove = false
// Com a soltura, o jogador perde o único token pelo qual enxerga.
let blinded = false
// O token "b" fica do outro lado da parede, fora da visão confirmada do jogador.
let beyond = false
let stamp = "opaque"
import { Doc, applyUpdate, encodeStateAsUpdate } from "yjs"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { admit } from "@/features/campaigns/server/realtime/room"
import { shareTable } from "@/features/campaigns/server/floors/hub"
import {presentations} from '@/features/campaigns/server/media/realtime'
const read=vi.hoisted(()=>vi.fn(async(_filter:Record<string,unknown>)=>true))
vi.mock('@/features/campaigns/models/journal',async(original)=>({...(await original<object>()),JournalEntries:{exists:read}}))
vi.mock('@/features/campaigns/models/media',()=>({Shares:{exists:async({recipients}:{recipients:string})=>recipients==='p'}}))
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { daylight } from "@/features/campaigns/vision/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { isRevealed } from "@/features/campaigns/server/realtime/glimpses"
import type { tokenService } from "@/features/campaigns/server/tokens"
const reading = vi.fn(async () => {})
// "group": o token "b" fica oculto dos jogadores, no mesmo grupo de "a" e com luz própria.
// "hidden": "a" e "b" ficam ocultos e agrupados, só "b" tem luz, e o jogador vê apenas o próprio token "c".
// "scout": no escuro, "a" leva a tocha e "b" é um adversário longe, fora da visão.
let torches: false | "pair" | "dark" | "group" | "hidden" | "scout" = false
let hiddenIntensity = 1
const secret = () => torches === "hidden"
const grouped = () => (torches === "group" || secret() ? "g" : undefined)
let enemy = false
import { controller } from "@/features/hocuspocus/server/controller"
import type { CloseReason } from "@/features/hocuspocus/server/lifecycle"
import { collect, outcomes, published } from "../telemetry/signals"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { admittedUser } from "@/features/campaigns/server/admission-proof"
import { RECOVERIES_PER_MINUTE } from "@/features/campaigns/server/telemetry"
import { currentSessionVersion } from "@/features/auth/auth-options"
import { requirePermissions } from "@/features/perfix/server/access"
const commit = vi.hoisted(() => vi.fn())
const rollPosition = vi.hoisted(() => vi.fn(async (_: string, __: { memberId: string; owner: boolean }, ___?: number) => 1))
vi.mock("@/features/campaigns/server/dice-rolls", () => ({ commitRoll: commit, rollPosition }))
const checks = vi.hoisted(() => ({ openCheck: vi.fn(), openInitiative: vi.fn(), cancelCheck: vi.fn(), dismissCheck: vi.fn(), checkViews: vi.fn() }))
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
            bindings.module === "campaign-vision" ? { info: (data: object, msg: string) => logged({ ...bindings, ...data }, msg), warn: (data: object, msg: string) => logged({ ...bindings, ...data }, msg), error: (data: object, msg: string) => logged({ ...bindings, ...data }, msg) } : original.loggerFor(bindings),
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
                moved ? 2 : 1,
                observerMoves && moved ? { x: 21, y: 5 } : { x: 1, y: 2 },
                1,
            )
            const light = { enabled: true, bright: 2, dim: 1, intensity: 1, angle: 360, direction: 0, color: "#ffffff" }
            const view = projectScene(
                torches
                    ? [
                          ...(secret() ? [{ ...t, id: "c".repeat(24), light: undefined }] : []),
                          { ...t, light: secret() ? undefined : light, groupId: grouped() },
                          {
                              ...t,
                              id: "b".repeat(24),
                              revision: secret() && moved ? 2 : 1,
                              position: torches === "scout" ? { x: 600, y: 10 } : secret() && moved ? { x: 35, y: 35 } : { x: 9, y: 10 },
                              light: torches !== "dark" && torches !== "scout" ? { ...light, intensity: secret() ? hiddenIntensity : 1 } : undefined,
                              groupId: grouped(),
                          },
                      ]
                    : [
                          t,
                          ...(reveal && moved ? [{ ...t, id: "b".repeat(24), revision: 1, position: { x: 9, y: 10 } }] : []),
                          ...(beyond ? [{ ...t, id: "b".repeat(24), revision: 1, position: { x: 300, y: -600 } }] : []),
                      ],
                (token) => ({
                    view: { ...token, color: "#ffffff", canMove: true, canFrame: true },
                    key: undefined,
                    asset: undefined,
                    public: secret() ? token.id.startsWith("c") : torches !== "group" || token.id === t.id,
                    missing: false,
                    responsible: blinded && moved ? undefined : token.id.startsWith(secret() ? "c" : "a") ? "p" : torches === "scout" || beyond ? undefined : "novo",
                }),
                torches
                    ? { ...emptyGraph(), ambient: { ...daylight, shared: true, level: torches === "pair" ? "bright" : "dark" } }
                    : (geometry ?? emptyGraph()),
                initialGrid,
            )(torches ? actor.id : "p")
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
                    ...(actor.id === "gm" || (torches && torches !== "scout" && !grouped()) || (enemy && !moved) || (reveal && moved)
                        ? [{ id: "b".repeat(24), position: { x: 9, y: 10 }, canMove: true, revision: 1, groupId: actor.id === "gm" ? grouped() : undefined }]
                        : []),
                ],
                barriers: geometry ? projectBarriers(geometry, stamp, actor.id === "gm") : undefined,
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
let receive: Parameters<typeof controller>[1], close: (reason?: CloseReason) => void, doc: Doc
const send = vi.fn(),
    revoke = vi.fn(),
    flush = vi.fn(async () => {}),
    grant = vi.fn(async (clientId: number) => ({ id: String(clientId), token: "", until: Date.now() + 30000, url: "", name: "" }))
const message = (id: string, m: unknown) => receive({ id, type: "message", payload: JSON.stringify(m) })
let editing: PromiseWithResolvers<void> | undefined
beforeEach(() => {
    loadCore.mockReset().mockRejectedValue(new EngineFailure("artifact"))
    rustPrefix.mockReset()
    editing = undefined
    moved = false
    observerMoves = false
    reveal = false
    unseenMove = false
    blinded = false
    beyond = false
    stamp = "opaque"
    enemy = false
    campaignRevision = 1
    torches = false
    geometry = undefined
    vi.clearAllMocks()
    sound.readSound.mockResolvedValue(soundView)
    doc = new Doc()
    vi.mocked(controller).mockImplementation(async (_, onEvent, end) => {
        receive = onEvent
        let ended = false
        close = (reason: CloseReason = "scene") => {
            if (ended) return
            ended = true
            end(reason)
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
it('o documento abre só na tela de quem foi escolhido e ainda pode lê-lo',async()=>{
 await joined();await admit(scope,actor('novo'),3,true);receive({id:'3',type:'join',payload:''});await vi.waitFor(()=>expect(send).toHaveBeenCalledWith('3',expect.objectContaining({type:'roster'})))
 const opened=()=>send.mock.calls.filter(([,data])=>data.type==='document-present').map(([id])=>id)
 const event={type:'document-present' as const,presentationId:crypto.randomUUID(),entryId:'e'.repeat(24)}
 for(const present of presentations)present(scope.id,event,['p'])
 await vi.waitFor(()=>expect(opened()).toEqual(['2']))
 expect(read.mock.calls).toHaveLength(1);expect(read.mock.calls[0]![0]).toMatchObject({campaignId:scope.id,_id:event.entryId})
 read.mockResolvedValue(false)
 for(const present of presentations)present(scope.id,event)
 // O mestre nunca é consultado: os dois jogadores são, e nenhum recebe.
 await vi.waitFor(()=>expect(read).toHaveBeenCalledTimes(3));expect(opened()).toEqual(['2'])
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
async function torchRoom(mode: Exclude<typeof torches, false>) {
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
                targets: [{ id: (id === "3" || id === "4" ? "b" : id === "2" && secret() ? "c" : "a").repeat(24), revision: 1 }],
            },
        })
    return { reserve, move }
}
const framesTo = (peer: string) => send.mock.calls.filter(([id, m]) => id === peer && m.type === "frame").map(([, m]) => m)
/** Avisos de tokens e desenhos revelados, já remontados. */
const glimpsesTo = (peer: string): { items: { id: string; position: { x: number } }[]; drawings: { id: string }[] }[] =>
    send.mock.calls.filter(([id, m]) => id === peer && m.type === "glimpse").map(([, m]) => JSON.parse(m.chunk))
const batchTo = (peer: string) =>
    JSON.parse(
        send.mock.calls
            .filter(([id, m]) => id === peer && m.type === "perspective")
            .map(([, m]) => m.chunk)
            .join(""),
    )
const [hero, foe] = ["a".repeat(24), "b".repeat(24)]
/** Os quadros de um gesto têm intervalo mínimo de 40 ms na sala. */
const pause = () => new Promise((r) => setTimeout(r, 50))
const line = (x: number) => newShape("line", [{ x, y: 10 }, { x: x + 10, y: 10 }])!
it.each([false, true, "seleção mista"])("encerra o quadro do movimento só depois da gravação (cancelamento=%s)", async (end) => {
    const cancel = end === true
    const { reserve, move } = await torchRoom("pair")
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(framesTo("3")).toHaveLength(1))
    send.mockClear()
    const operation = crypto.randomUUID()
    if (!cancel)
        message("2", {
            type: "command",
            operation,
            ...(end
                ? { kind: "group", cmd: { action: "move", delta: { x: 20, y: 3 }, targets: [{ type: "token", id: hero, revision: 1 }] } }
                : { kind: "tokens", cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: hero, revision: 1 }] } }),
        })
    message("2", { type: "cancel", session, sequence: 2 })
    if (cancel) {
        expect(framesTo("3")).toEqual([expect.objectContaining({ session, items: undefined })])
        expect(moved).toBe(false)
    } else {
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "ack", operation })))
        expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "perspective" }))
        expect(framesTo("3")).toEqual([])
    }
})
it("registra a reconstrução com tempos e contagens, sem conteúdo do mapa, e não registra os arrastes", async () => {
    const { reserve, move } = await torchRoom("dark")
    expect(logged.mock.calls.find(([, msg]) => msg === "campaign.vision.rebuild")?.[0]).toMatchObject({
        module: "campaign-vision",
        campaignId: "table",
        totalMs: expect.any(Number),
        sendMs: expect.any(Number),
        bytes: expect.any(Number),
    })
    const lines = logged.mock.calls.length
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(framesTo("3")).toHaveLength(1))
    expect(logged.mock.calls).toHaveLength(lines)
})
it("mostra o token e o desenho que entram na visão antes da soltura e os retira quando o jogador volta", async () => {
    const { reserve, move } = await torchRoom("scout")
    message("1", { type: "command", kind: "drawings", operation: crypto.randomUUID(), cmd: { action: "create", shape: line(600) } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack" })))
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id !== "1"))).not.toContain(foe)
    const session = await reserve("2")
    move("2", session, 560, 1)
    // Quem arrasta e quem divide a visão com ele recebem o mesmo, com o acesso de cada um.
    for (const peer of ["2", "3"]) {
        await vi.waitFor(() => expect(glimpsesTo(peer)).toHaveLength(1))
        expect(glimpsesTo(peer)[0]).toMatchObject({ items: [{ id: foe, position: { x: 600 } }], drawings: [{ id: "d" }] })
    }
    expect(isRevealed({ campaignId: "table", sceneId: "scene" }, "p", foe)).toBe(true)
    // Parado ou com o mesmo conjunto à vista, nada é reenviado.
    await pause()
    move("2", session, 565, 2)
    await new Promise((r) => setTimeout(r, 150))
    expect(glimpsesTo("2")).toHaveLength(1)
    move("2", session, 1, 3)
    await vi.waitFor(() => expect(glimpsesTo("2")).toHaveLength(2))
    expect(glimpsesTo("2")[1]).toEqual({ items: [], drawings: [] })
    expect(isRevealed({ campaignId: "table", sceneId: "scene" }, "p", foe)).toBe(false)
    expect(glimpsesTo("1")).toEqual([])
    expect(moved).toBe(false)
})
it.each(["cancelamento", "saída", "expiração", "nova sessão", "Ver como"])("retira o que o arraste revelou por %s", async (reason) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const { reserve, move } = await torchRoom("scout")
    let now = Date.now()
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
    const sender = reason === "Ver como" ? "1" : "2"
    try {
        const session = await reserve(sender)
        move(sender, session, 560, 1)
        await vi.waitFor(() => expect(glimpsesTo("3")).toHaveLength(1))
        expect(glimpsesTo("3")[0].items).toHaveLength(1)
        if (reason === "cancelamento") message(sender, { type: "cancel", session, sequence: 2 })
        if (reason === "saída") receive({ id: sender, type: "leave", payload: "" })
        if (reason === "nova sessão") await reserve(sender, 2)
        if (reason === "Ver como") message(sender, { type: "observe", member: "a".repeat(24) })
        if (reason === "expiração") {
            now += 1600
            await vi.advanceTimersByTimeAsync(1000)
        }
        await vi.waitFor(() => expect(glimpsesTo("3")).toHaveLength(2))
        expect(glimpsesTo("3")[1]).toEqual({ items: [], drawings: [] })
        expect(moved).toBe(false)
    } finally {
        clock.mockRestore()
    }
})
it("uma mudança na mesa durante o arraste leva no próprio lote o que já estava revelado", async () => {
    const { reserve, move } = await torchRoom("scout")
    const session = await reserve("2")
    move("2", session, 560, 1)
    await vi.waitFor(() => expect(glimpsesTo("2")).toHaveLength(1))
    send.mockClear()
    message("1", { type: "command", kind: "drawings", operation: crypto.randomUUID(), cmd: { action: "create", shape: line(600) } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack" })))
    expect(batchTo("2").glimpse).toMatchObject({ items: [{ id: foe }], drawings: [{ id: "d" }] })
    expect(glimpsesTo("2")).toEqual([])
    // Depois da soltura, vale só a posição gravada.
    send.mockClear()
    message("2", { type: "command", kind: "tokens", operation: crypto.randomUUID(), cmd: { action: "move", free: true, position: { x: 560, y: 5 }, targets: [{ id: hero, revision: 1 }] } })
    message("2", { type: "cancel", session, sequence: 2 })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "ack" })))
    expect(batchTo("2")).not.toHaveProperty("glimpse")
})
it("a soltura encerra no próprio lote a luz oculta que o jogador acompanhava", async () => {
    const { reserve, move } = await torchRoom("hidden")
    const session = await reserve("1")
    move("1", session, 21, 1)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(1))
    expect(framesTo("2")[0]).toMatchObject({ items: [], sources: [{ key: expect.any(String) }] })
    const { key, position } = framesTo("2")[0].sources[0]
    send.mockClear()
    const operation = crypto.randomUUID()
    message("1", { type: "command", kind: "tokens", operation, cmd: { action: "move", free: false, position: { x: 21, y: 5 }, targets: [{ id: hero, revision: 1 }] } })
    message("1", { type: "cancel", session, sequence: 2 })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    const { ended, board } = batchTo("2")
    expect(ended).toEqual([session])
    // A grade encaixou a tocha fora do último ponto livre: a posição do lote é a que vale.
    const settled = board.vision.scene.sources.find((s: { key: string }) => s.key === key).position
    expect(settled).toEqual({ x: 35, y: 35 })
    expect(settled).not.toEqual(position)
    expect(framesTo("2")).toEqual([])
})
it("um lote no meio do arraste não o encerra, e o cancelamento seguinte ainda chega", async () => {
    const { reserve, move } = await torchRoom("scout")
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(framesTo("3")).toHaveLength(1))
    send.mockClear()
    message("1", { type: "command", kind: "drawings", operation: crypto.randomUUID(), cmd: { action: "create", shape: line(20) } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack" })))
    expect(batchTo("3")).not.toHaveProperty("ended")
    message("2", { type: "cancel", session, sequence: 2 })
    await vi.waitFor(() => expect(framesTo("3")).toEqual([expect.objectContaining({ session, items: undefined })]))
})
it("o token que o mestre arrasta para dentro da visão chega antes do quadro dele e some antes do encerramento", async () => {
    const { reserve } = await torchRoom("scout")
    const session = await reserve("1")
    send.mockClear()
    const drag = (x: number, sequence: number) =>
        message("1", { type: "frame", session, sequence, value: { action: "move", free: true, position: { x, y: 5 }, targets: [{ id: foe, revision: 1 }] } })
    drag(500, 1)
    await pause()
    // Fora da visão, nenhuma mensagem denuncia o movimento.
    expect(send.mock.calls.filter(([id]) => id === "2")).toEqual([])
    await new Promise((r) => setTimeout(r, 100))
    drag(60, 2)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(1))
    message("1", { type: "cancel", session, sequence: 3 })
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(2))
    expect(send.mock.calls.filter(([id]) => id === "2").map(([, m]) => m.type)).toEqual(["glimpse", "frame", "glimpse", "frame"])
    expect(glimpsesTo("2").map((g) => g.items.map((t) => [t.id, t.position.x]))).toEqual([[[foe, 60]], []])
    expect(framesTo("2")[0].items).toEqual([{ id: foe, revision: 1, position: { x: 60, y: 5 } }])
    expect(framesTo("2")[1]).toMatchObject({ session, items: undefined })
    // Nem a numeração conta que houve um quadro fora da visão.
    expect(framesTo("2").map((m) => m.delivery)).toEqual([1, 2])
})
it("avisa que o token saiu da visão no arraste alheio, sem encerrar o gesto, e o devolve quando ele volta", async () => {
    const { reserve, move } = await torchRoom("dark")
    await admit(scope, actor("novo"), 4, true)
    receive({ id: "4", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("4", expect.objectContaining({ type: "roster" })))
    const first = await reserve("3")
    move("3", first, 21, 1)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(1))
    expect(framesTo("2")[0].items).toEqual([expect.objectContaining({ id: foe, position: { x: 21, y: 5 } })])
    expect(framesTo("2")[0]).not.toHaveProperty("gone")
    await pause()
    move("3", first, 400, 2)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(2))
    // O token ainda enxerga pelo grupo: a posição segue só com o código da fonte.
    expect(framesTo("2")[1]).toMatchObject({ session: first, items: [], gone: [foe], sources: [{ key: expect.any(String), position: { x: 400, y: 5 } }] })
    expect(framesTo("1").at(-1)).toMatchObject({ items: [{ id: foe, position: { x: 400 } }] })
    // A outra aba do mesmo jogador substitui o gesto.
    const second = await reserve("4")
    move("4", second, 25, 1)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(3))
    expect(framesTo("2")[2]).toMatchObject({ session: second, items: [{ id: foe, position: { x: 25 } }] })
    message("4", { type: "cancel", session: second, sequence: 2 })
    expect(framesTo("2").at(-1)).toMatchObject({ session: second, items: undefined })
})
it("leva a luz do membro oculto do grupo sem identificá-lo: o mestre vê o token, os jogadores só a fonte", async () => {
    const { reserve, move } = await torchRoom("group")
    const hidden = batchTo("3").board.vision.scene.sources.find((s: { id?: string }) => !s.id)
    expect(hidden).toMatchObject({ lead: { id: hero, offset: { x: 8, y: 8 } }, light: expect.anything() })
    const session = await reserve("2")
    move("2", session, 21, 1)
    await vi.waitFor(() => expect(framesTo("3")).toHaveLength(1))
    expect(framesTo("1")[0].items).toEqual([
        expect.objectContaining({ id: hero, position: { x: 21, y: 5 } }),
        expect.objectContaining({ id: foe, position: { x: 29, y: 13 } }),
    ])
    expect(framesTo("3")[0]).toMatchObject({ items: [{ id: hero }], sources: [{ key: hidden.key, position: { x: 29, y: 13 } }] })
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id !== "1"))).not.toContain(foe)
})
it.each([1, 0])("move a luz de um grupo todo oculto sem dizer nada dos tokens; apagada, não manda nada (intensidade %s)", async (intensity) => {
    hiddenIntensity = intensity
    try {
        const { reserve, move } = await torchRoom("hidden")
        const session = await reserve("1")
        send.mockClear()
        move("1", session, 21, 1)
        await vi.waitFor(() => expect(framesTo("2").length).toBe(intensity))
        await new Promise((r) => setTimeout(r, 150))
        message("1", { type: "cancel", session, sequence: 2 })
        const sent = send.mock.calls.filter(([id]) => id === "2").map(([, m]) => m)
        expect(JSON.stringify(sent)).not.toMatch(/a{24}|b{24}|lead/)
        if (!intensity) return expect(sent).toEqual([])
        expect(sent).toEqual([
            expect.objectContaining({ type: "frame", items: [], sources: [{ key: expect.any(String), position: { x: 29, y: 13 } }] }),
            expect.objectContaining({ type: "frame", session, items: undefined }),
        ])
    } finally {
        hiddenIntensity = 1
    }
})
it("a numeração dos quadros é de cada destinatário e não conta o que ele não recebeu", async () => {
    const { reserve, move } = await torchRoom("dark")
    const session = await reserve("3")
    move("3", session, 21, 1)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(1))
    await pause()
    move("3", session, 22, 2)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(2))
    message("3", { type: "cancel", session, sequence: 3 })
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(3))
    const next = await reserve("3", 2)
    move("3", next, 23, 1)
    await vi.waitFor(() => expect(framesTo("2")).toHaveLength(4))
    for (const peer of ["1", "2"]) expect(framesTo(peer).map((m) => m.delivery)).toEqual(framesTo(peer).map((_, i) => i + 1))
    expect(framesTo("2").every((m) => Number.isInteger(m.generation) && m.generation > 0)).toBe(true)
    expect(framesTo("3")).toEqual([])
})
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
    // Total longo: um número curto pode aparecer por acaso no UUID da operação.
    commit.mockResolvedValueOnce({ entry: { result: { rollId: "cega", total: 987654321 } }, repeated: false, visibility: "secret" })
    const answer = { type: "check-roll", operation: crypto.randomUUID(), check }
    message("2", answer)
    await answered(answer.operation)
    expect(received("dice-result")).toEqual(["1"])
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id !== "1"))).not.toContain("987654321")
    expect(states()).toEqual([["1", "mestre"], ["2", "p"], ["4", "p"]])
    expect(send.mock.calls.some(([id]) => id === "3")).toBe(false)
})
it("o pedido de iniciativa chega só ao responsável, e a resposta atualiza o combate de toda a mesa", async () => {
    await fullTable()
    const check = "c".repeat(24)
    checks.checkViews.mockResolvedValue((reader: { memberId: string; owner: boolean }) => [{ id: check, for: reader.owner ? "mestre" : reader.memberId }])
    checks.openInitiative.mockResolvedValueOnce({ campaignId: "table", check, members: ["p"] })
    const ask = { type: "check-initiative", operation: crypto.randomUUID(), character: "d".repeat(24), encounter: "e" }
    message("1", ask)
    await answered(ask.operation)
    expect(checks.openInitiative).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ id: "gm" }), { operation: ask.operation, character: ask.character, encounter: "e" })
    expect(received("check-state")).toEqual(["1", "2", "4"])
    expect(send.mock.calls.some(([id]) => id === "3")).toBe(false)
    for (const id of ["1", "2", "3", "4"]) message(id, { type: "combat-watch" })
    await vi.waitFor(() => expect(received("combat-state")).toEqual(["1", "2", "3", "4"]))
    for (const ordered of [true, false]) {
        send.mockClear()
        projection.sequence++
        commit.mockResolvedValueOnce({ entry: { result: { rollId: `iniciativa-${ordered}` } }, repeated: false, visibility: "public", ordered })
        const answer = { type: "check-roll", operation: crypto.randomUUID(), check }
        message("2", answer)
        await answered(answer.operation)
        expect(received("combat-state")).toEqual(ordered ? ["1", "2", "3", "4"] : [])
    }
})
it("o encerramento de um pedido chega ao responsável e ao mestre sem depender da ordem do combate", async () => {
    await fullTable()
    for (const id of ["1", "2", "3", "4"]) message(id, { type: "combat-watch" })
    await vi.waitFor(() => expect(received("combat-state")).toEqual(["1", "2", "3", "4"]))
    send.mockClear()
    const check = "c".repeat(24)
    checks.checkViews.mockResolvedValue((reader: { memberId: string; owner: boolean }) => [{ id: check, for: reader.owner ? "mestre" : reader.memberId }])
    shareTable({ campaignId: "table", kind: "check", change: { campaignId: "table", check, members: ["p"] } })
    await vi.waitFor(() => expect(received("check-state")).toEqual(["1", "2", "4"]))
    // Nenhuma projeção do combate mudou, e quem não foi chamado não recebe nada.
    expect(send.mock.calls.every(([id, m]) => m.type === "check-state" && id !== "3")).toBe(true)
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
    // O mestre vê o token no último ponto aceito, como quem arrasta, e nunca depois da parede.
    expect(framesTo("1").map((m) => m.items.map((t: { position: object }) => t.position))).toEqual([[{ x: 61, y: 2 }]])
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
    const step = async (path: number[], from?: number, wait = 50, seen = "opaque") => {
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
                stamp: seen,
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
it.each(["clássico", "Rust"])("valida só o trecho novo a partir do último ponto aceito e responde com contagem absoluta (%s)", async (motor) => {
    if (motor === "Rust") rustRoom()
    const { step, clock } = await corridorGesture()
    try {
        const call = () => vi.mocked(validPrefix).mock.calls.at(-1)!
        // O teste curto do carregamento também consulta o binário: conta só o que a sala pedir daqui em diante.
        rustPrefix.mockClear()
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
        expect(rustPrefix.mock.calls.length > 0).toBe(motor === "Rust")
    } finally {
        clock.mockRestore()
    }
})
it.each([[true, "clássico"], [false, "clássico"], [true, "Rust"], [false, "Rust"]])("uma mudança nas paredes durante o arraste confere o caminho de novo (porta fechada=%s, %s)", async (shut, motor) => {
    if (motor === "Rust") rustRoom()
    beyond = true
    // Parede longa, com o vão da porta entre y = -140 e y = 210.
    const base = corridor(true)
    geometry = {
        ...base,
        vertices: base.vertices.map((v, i) => ({ ...v, y: i ? 700 : -700 })),
        doors: base.doors.map((d) => ({ ...d, start: 0.4, end: 0.65 })),
    }
    vi.mocked(readBarrierGeometry).mockImplementation(async () => ({ graph: geometry!, stamp, segments: resolveBlockingSegments(geometry!) }))
    await joined()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    message("2", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.find(([, m]) => m.type === "reserved")![1].session
    const drag = (sequence: number) =>
        message("2", {
            type: "frame",
            session,
            sequence,
            value: { action: "move", free: true, stamp: "opaque", targets: [{ id: hero, revision: 1 }], path: [{ x: 200, y: 0 }], position: { x: 201, y: 2 } },
        })
    drag(1)
    await vi.waitFor(() => expect(glimpsesTo("2").at(-1)?.items).toMatchObject([{ id: foe }]))
    expect(framesTo("3")).toHaveLength(1)
    geometry = { ...geometry, doors: geometry.doors.map((d) => ({ ...d, open: !shut, secret: true })) }
    stamp = "outra"
    send.mockClear()
    const operation = crypto.randomUUID()
    message("1", { type: "command", kind: "barriers", operation, cmd: { action: "replace", stamp: "opaque", graph: geometry } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    if (!shut) return expect(batchTo("2").glimpse.items).toMatchObject([{ id: foe }])
    expect(batchTo("2")).not.toHaveProperty("glimpse")
    expect(batchTo("3").ended).toEqual([session])
    // Um quadro ainda com as paredes antigas é recusado e não traz de volta o que estava do outro lado.
    await pause()
    drag(2)
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "obstructed", session, sequence: 2 })))
    await new Promise((r) => setTimeout(r, 150))
    expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "2"))).not.toContain(foe)
})
it("a cena editada por fora da sala chega aos participantes sem derrubar a conexão nem o arraste em andamento (DND-159)", async () => {
    const { step, clock } = await corridorGesture()
    try {
        expect(await step([10, 20])).toMatchObject({ type: "allowed", count: 2 })
        // O editor do mestre em Cenas abriu a passagem: só a sala desta cena relê.
        const open = { ...geometry!, walls: [], doors: [] }
        geometry = open
        stamp = "editada"
        vi.mocked(readBarrierGeometry).mockImplementation(async () => ({ graph: open, stamp, segments: resolveBlockingSegments(open) }))
        send.mockClear()
        shareTable({ campaignId: "table", kind: "scene", sceneId: "outra" })
        shareTable({ campaignId: "outra", kind: "scene", sceneId: "scene" })
        await pause()
        expect(send).not.toHaveBeenCalled()
        shareTable({ campaignId: "table", kind: "scene", sceneId: "scene" })
        await vi.waitFor(() => {
            for (const peer of ["1", "2"]) expect(JSON.stringify(send.mock.calls.filter(([id]) => id === peer))).toContain("editada")
        })
        expect(JSON.stringify(send.mock.calls)).not.toContain('"ended":["')
        // Com paredes novas, a sala confere o caminho desde o início. O mesmo gesto segue e já atravessa onde havia parede.
        expect(await step([10, 20, 40, 80], 0, 100, "editada")).toMatchObject({ type: "allowed", count: 4, delta: { x: 80, y: 0 } })
        expect(revoke).not.toHaveBeenCalled()
        expect(doc.isDestroyed).toBe(false)
    } finally {
        clock.mockRestore()
    }
})
it("se a sala não consegue reler a cena editada, ela fecha para todos reconectarem (DND-159)", async () => {
    geometry = corridor(false, true)
    vi.mocked(readBarrierGeometry).mockResolvedValue({ graph: geometry, stamp: "opaque", segments: resolveBlockingSegments(geometry) })
    await joined()
    vi.mocked(readBarrierGeometry).mockRejectedValueOnce(new Error("banco fora do ar"))
    shareTable({ campaignId: "table", kind: "scene", sceneId: "scene" })
    await vi.waitFor(() => expect(doc.isDestroyed).toBe(true))
})
/** Com o quadro novo já lido, deixa sem resposta a conferência de acesso de uma pessoa: a entrega a ela fica parada. */
function holdAccess(member: string) {
    const pending = Promise.withResolvers<number>(),
        held = vi.fn(() => pending.promise)
    reading.mockClear()
    vi.mocked(currentSessionVersion).mockImplementation(async (userId) => (userId === member && reading.mock.calls.length ? held() : 1))
    return { ...pending, held }
}
it("responde aos quadros de movimento enquanto a reconstrução de quem entra espera a conferência do acesso", async () => {
    const { step, clock } = await corridorGesture()
    const pending = holdAccess("novo")
    try {
        await admit(scope, actor("novo"), 3, true)
        receive({ id: "3", type: "join", payload: "" })
        await vi.waitFor(() => expect(pending.held).toHaveBeenCalled())
        expect(await step([10, 20])).toMatchObject({ type: "allowed", count: 2 })
        expect(await step([30], 2)).toMatchObject({ type: "allowed", count: 3 })
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" }))
        pending.resolve(1)
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    } finally {
        clock.mockRestore()
        pending.resolve(1)
        vi.mocked(currentSessionVersion).mockImplementation(async () => 1)
    }
})
it("responde a um segundo arraste enquanto a reconstrução de uma soltura espera a conferência do acesso", async () => {
    const { clock } = await corridorGesture()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    observerMoves = true
    const pending = holdAccess("novo")
    try {
        message("2", { type: "reserve", order: 2, requestId: crypto.randomUUID() })
        await vi.waitFor(() => expect(send.mock.calls.filter(([id, m]) => id === "2" && m.type === "reserved")).toHaveLength(2))
        const session = send.mock.calls.filter(([id, m]) => id === "2" && m.type === "reserved").at(-1)![1].session
        const operation = crypto.randomUUID()
        // O mestre solta um token: a soltura refaz a visão de todos e a de "novo" fica pendurada.
        message("1", {
            type: "command",
            kind: "tokens",
            operation,
            cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: "a".repeat(24), revision: 1 }] },
        })
        await vi.waitFor(() => expect(pending.held).toHaveBeenCalled())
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
        // O quadro valida pela revisão nova já aplicada, sem esperar a entrega nem o fim do comando.
        await vi.waitFor(() =>
            expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "allowed", session, sequence: 1, count: 1 })),
        )
        expect(send).not.toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation }))
        pending.resolve(1)
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation: queued })))
    } finally {
        clock.mockRestore()
        pending.resolve(1)
        vi.mocked(currentSessionVersion).mockImplementation(async () => 1)
    }
})
it("não repassa gestos pela perspectiva nova a quem perdeu o acesso enquanto a revalidação está pendente", async () => {
    reveal = true
    observerMoves = true
    await joined()
    await admit(scope, actor("novo"), 3, true)
    receive({ id: "3", type: "join", payload: "" })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
    message("1", { type: "reserve", order: 1, requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "reserved" })))
    const session = send.mock.calls.filter(([id, m]) => id === "1" && m.type === "reserved").at(-1)![1].session
    // A sessão de "novo" é revogada depois da entrada: a checagem em cache ainda o aceitaria e a nova ainda não respondeu.
    const revoked = holdAccess("novo")
    try {
        // A soltura torna o token "b" visível na perspectiva nova; a revalidação de "novo" fica pendurada.
        message("1", {
            type: "command",
            kind: "tokens",
            operation: crypto.randomUUID(),
            cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: "a".repeat(24), revision: 1 }] },
        })
        await vi.waitFor(() => expect(revoked.held).toHaveBeenCalled())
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
        // A revalidação recusa: nada da perspectiva nova chega a "novo".
        revoked.resolve(2)
        await new Promise((r) => setTimeout(r, 50))
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "frame" }))
        expect(JSON.stringify(send.mock.calls.filter(([id]) => id === "3"))).not.toContain("b".repeat(24))
    } finally {
        revoked.resolve(2)
        vi.mocked(currentSessionVersion).mockImplementation(async () => 1)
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
        expect(send.mock.calls.filter(([id]) => id === "2").slice(sentToPlayer)).toEqual([
            ["2", { type: "frame", member: "gm", session, sequence: 2, delivery: 2, generation: 1 }],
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
it("repassa a prévia de tamanho e ângulo do mestre só a quem vê o token, sem mexer na visão", async () => {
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
    expect(send).not.toHaveBeenCalledWith("2", expect.objectContaining({ type: "glimpse" }))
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
    vi.mocked(readBarrierGeometry).mockImplementation(async () => ({ graph: geometry!, stamp, segments: resolveBlockingSegments(geometry!) }))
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
    stamp = "aberta"
    send.mockClear()
    const operation = crypto.randomUUID()
    message("1", { type: "command", kind: "barriers", operation, cmd: { action: "replace", stamp: "opaque", graph: geometry } })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "ack", operation })))
    const second = vision("2")
    expect(second.walls).not.toEqual(first.walls)
    expect(second).not.toHaveProperty("scene")
    // O jogador continua vendo pelos mesmos olhos: a mesa não pisca.
    expect(send).not.toHaveBeenCalledWith("2", expect.objectContaining({ type: "cover" }))
})
it("cobre a mesa antes do quadro novo quando o jogador perde os olhos pelos quais via", async () => {
    blinded = true
    await joined()
    send.mockClear()
    message("1", {
        type: "command",
        kind: "tokens",
        operation: crypto.randomUUID(),
        cmd: { action: "move", free: true, position: { x: 21, y: 5 }, targets: [{ id: hero, revision: 1 }] },
    })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "perspective" })))
    const types = send.mock.calls.filter(([id]) => id === "2").map(([, m]) => m.type)
    expect(types.filter((t) => t === "cover")).toHaveLength(1)
    expect(types.indexOf("cover")).toBeLessThan(types.indexOf("perspective"))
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

const closed = (reason: string) => published("dndicas_campaign_rooms_closed_total", { reason })
it("quem perdeu o acesso sai sozinho ao abrir ou comandar o combate, e a sala segue para os demais (DND-108)", async () => {
    await joined()
    for (const denied of [{ type: "combat-watch", requestId: crypto.randomUUID() }, { type: "combat", operation: crypto.randomUUID(), revision: 1, cmd: { action: "next" } }]) {
        revoke.mockClear()
        await admit(scope, actor("p"), 3, false)
        receive({ id: "3", type: "join", payload: "" })
        await vi.waitFor(() => expect(send).toHaveBeenCalledWith("3", expect.objectContaining({ type: "roster" })))
        send.mockClear()
        vi.mocked(requirePermissions).mockImplementationOnce(() => {
            throw new DomainError(403, "Sem acesso")
        })
        message("3", denied)
        await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("3"))
        expect(presentations.size).toBe(1)
        expect(send).not.toHaveBeenCalledWith("3", expect.objectContaining({ type: "combat-state" }))
    }
    message("1", { type: "combat-watch", requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("1", expect.objectContaining({ type: "combat-state" })))
})
it("a falha técnica fecha a sala, com o motivo contado e um registro sem dados da campanha (DND-108)", async () => {
    collect()
    await joined()
    const before = closed("failure")
    vi.mocked(requirePermissions).mockImplementationOnce(() => {
        throw Object.assign(new Error("mongodb://interno Lia"), { code: 91 })
    })
    message("2", { type: "combat-watch", requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(presentations.size).toBe(0))
    expect(closed("failure")).toBe(before + 1)
    const entry = logged.mock.calls.find(([, name]) => name === "campaign.table.room-failed")!
    expect(entry[0]).toEqual({ module: "campaign-vision", campaignId: scope.id, reason: "Error", code: 91 })
})
it("conta a entrada de quem recebeu a mesa, a recusa e cada sala uma vez, pelo motivo do encerramento (DND-108)", async () => {
    collect()
    const start = outcomes("table.join"),
        rooms = published("dndicas_campaign_rooms_opened_total")
    await joined()
    await vi.waitFor(() => expect(outcomes("table.join").ok).toBe((start.ok ?? 0) + 2))
    expect(published("dndicas_campaign_rooms_opened_total")).toBe(rooms + 1)
    vi.mocked(requirePermissions).mockImplementationOnce(() => {
        throw new DomainError(403, "Sem acesso")
    })
    await expect(admit(scope, actor("p"), 3, false)).rejects.toMatchObject({ status: 403 })
    expect(outcomes("table.join").denied).toBe((start.denied ?? 0) + 1)
    const before = { scene: closed("scene"), administration: closed("administration") }
    close("administration")
    close("administration")
    expect([closed("administration"), closed("scene")]).toEqual([before.administration + 1, before.scene])
})
it("a mesa cheia diz que está cheia, sem parecer falta de acesso (DND-108)", async () => {
    await admit(scope, actor("gm"), 0, false)
    await Promise.all(Array.from({ length: 127 }, (_, i) => admit(scope, actor("p"), i + 1, false)))
    collect()
    const refused = outcomes("table.join").refused ?? 0
    await expect(admit(scope, actor("p"), 200, false)).rejects.toMatchObject({ status: 503, code: "TABLE_FULL" })
    expect(outcomes("table.join").refused).toBe(refused + 1)
})
it("o mestre sai e o jogador continua; só depois de 35 s sem ninguém a sala fecha, como vazia (DND-108)", async () => {
    collect()
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] })
    await joined()
    const before = { empty: closed("empty"), failure: closed("failure") }
    receive({ id: "1", type: "leave", payload: "" })
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("1"))
    send.mockClear()
    const operation = crypto.randomUUID()
    sound.commitSound.mockRejectedValueOnce(new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY"))
    message("2", { type: "sound", operation, revision: 1, cmd: { action: "stop", channel: "musica" } })
    await vi.waitFor(() => expect(sounds("2").at(-1)).toMatchObject({ type: "sound-refused", operation }))
    receive({ id: "2", type: "leave", payload: "" })
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("2"))
    vi.advanceTimersByTime(34_000)
    expect(closed("empty")).toBe(before.empty)
    vi.advanceTimersByTime(3_000)
    expect([closed("empty"), closed("failure")]).toEqual([before.empty + 1, before.failure])
})
it("a recusa ao entrar em Ver como encerra só a conexão do mestre, e a sala segue (DND-108)", async () => {
    await joined()
    vi.mocked(requirePermissions).mockImplementationOnce(() => {
        throw new DomainError(403, "Sem acesso")
    })
    message("1", { type: "observe", member: "a".repeat(24) })
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("1"))
    expect(presentations.size).toBe(1)
    message("2", { type: "combat-watch", requestId: crypto.randomUUID() })
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("2", expect.objectContaining({ type: "combat-state" })))
})
it("entrega a prova de admissão só com a coleta ligada e soma os pendentes que o navegador desistiu de conferir (DND-108)", async () => {
    vi.stubEnv("AUTH_SECRET", "segredo-de-teste")
    const proofs = () => send.mock.calls.filter(([, message]) => message.type === "roster").map(([id, message]) => [id, message.proof])
    try {
        telemetry.configure({ enabled: false })
        await joined()
        expect(proofs().every(([, proof]) => proof === undefined)).toBe(true)
        collect()
        send.mockClear()
        await admit(scope, actor("novo"), 3, true)
        receive({ id: "3", type: "join", payload: "" })
        await vi.waitFor(() => expect(proofs()).toHaveLength(3))
        expect(Object.fromEntries(proofs().map(([id, proof]) => [id, admittedUser(scope.id, proof)]))).toEqual({ 1: "gm", 2: "p", 3: "novo" })
        const lost = () => published("dndicas_campaign_sync_unsettled_total")
        const before = lost()
        const ended = published("dndicas_campaign_sync_recoveries_total")
        receive({ id: "2", type: "message", payload: JSON.stringify({ type: "lost", count: 3 }) })
        await vi.waitFor(() => expect(lost()).toBe(before + 3))
        // O mesmo limite por minuto dos demais desfechos.
        for (let i = 0; i < 3; i++) receive({ id: "2", type: "message", payload: JSON.stringify({ type: "lost", count: 100 }) })
        await vi.waitFor(() => expect(lost()).toBe(before + RECOVERIES_PER_MINUTE))
        // Não é desfecho de nenhum comando.
        expect(published("dndicas_campaign_sync_recoveries_total")).toBe(ended)
    } finally {
        vi.unstubAllEnvs()
    }
})
