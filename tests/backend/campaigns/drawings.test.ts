import { beforeAll, beforeEach, afterAll, afterEach, describe, vi, it, expect } from "vitest"
import { NextRequest } from "next/server"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { DomainError } from "@/lib/api/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Characters } from "@/features/campaigns/models/preparation"
import { Tokens } from "@/features/campaigns/models/tokens"
import { newToken } from "@/features/campaigns/tokens/schema"
import { DrawingOps, Drawings } from "@/features/campaigns/models/drawings"
import { sceneDrawings } from "@/features/campaigns/server/drawing-scenes"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { drawings, drawingService } from "@/features/campaigns/server/drawings"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { tableTokens } from "@/features/campaigns/server/tokens"
import { GET as operationResult } from "@/app/api/campaigns/[id]/table/operations/[operationId]/route"
import { GET as getTool, POST as postTool } from "@/app/api/campaigns/[id]/table/tools/[[...path]]/route"
import { DELETE } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { collect, outcomes, published } from "../telemetry/signals"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { admissionProof } from "@/features/campaigns/server/admission-proof"
import { RECOVERIES_PER_MINUTE, countLost, recoveryProof } from "@/features/campaigns/server/telemetry"
import { TableOps } from "@/features/campaigns/models/table-operations"
import { countedOutcomes } from "@/features/campaigns/models/counted-outcomes"
process.env.AUTH_SECRET ||= "segredo-de-teste"
const m = vi.hoisted(() => ({
    user: "p",
    allowed: true,
    revoked: new Set<string>(),
    revokeDuringRead: "",
    beforeAuth: vi.fn(),
    publish: vi.fn(),
    audit: vi.fn(),
}))
vi.mock("@/lib/db", () => ({ recordAudit: m.audit, dbConnect: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({
    authorizedUsers: async () => ["gm", "p", "q"],
    floorUsers: async () => ["gm", "p", "q"],
    notifyScenes: vi.fn(),
}))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        await m.beforeAuth()
        if (!m.allowed || key !== "campaigns.play") throw new DomainError(403, "Negado")
        return { id: m.user, realUserId: m.user }
    },
}))
vi.mock("@/features/perfix/server/access", () => ({
    // A sessão continua existindo quando a permissão acaba.
    requestAccess: async () => ({ userId: m.user }),
    requireAccess: async () => {
        if (!m.allowed || m.revoked.has(m.user)) throw new DomainError(403, "Negado")
        return { userId: m.user, realUserId: m.user, viewAsHeader: "none" }
    },
    resolveAccess: async (userId: string, _marker: string, session?: mongoose.ClientSession) => {
        const permissions = mongoose.connection.collection("test_tool_permissions")
        const revoked = await permissions.findOne({ campaignId: id, userId }, { session })
        if (session && m.revokeDuringRead && userId === "q") {
            // Escrita concorrente após a primeira leitura que fixa o snapshot do destinatário.
            await permissions.insertOne({ campaignId: id, userId: m.revokeDuringRead })
            m.revokeDuringRead = ""
        }
        return { userId, realUserId: userId, revoked: !!revoked }
    },
    requirePermissions: ({ userId, revoked }: { userId: string; revoked: boolean }, key: string) => {
        if (key !== "campaigns.play" || revoked || m.revoked.has(userId)) throw new DomainError(403, "Negado")
    },
}))
const oid = () => String(new mongoose.Types.ObjectId()),
    at = { x: 12, y: 15 },
    shape = newShape("note", [at], {}, "marcador-privado")!,
    create = { action: "create", shape }
let db: MongoMemoryReplSet, id: string, sceneId: string, player: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await mongoose.connection.createCollection("test_tool_permissions")
    await Promise.all([DrawingOps, Drawings, CampaignModel, MemberModel, Scenes].map((model) => model.createIndexes()))
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    m.user = "p"
    m.allowed = true
    m.revoked.clear()
    m.revokeDuringRead = ""
    m.beforeAuth.mockReset()
    id = oid()
    sceneId = oid()
    const scene = {
        name: "Sala",
        grid: initialGrid,
        mapId: oid(),
        mapVersionId: oid(),
    }
    await CampaignModel.create({
        _id: id,
        name: "Grupo",
        ownerId: "gm",
        table: {
            version: 1,
            activeScene: { sceneId, sceneRevision: 1, imageRevision: 1, ...scene },
        },
    })
    await Scenes.create({
        _id: sceneId,
        campaignId: id,
        createdBy: "gm",
        revision: 1,
        ...scene,
    })
    for (const userId of ["gm", "p", "q"]) {
        const member = await MemberModel.create({
            campaignId: id,
            userId,
            primaryColor: "#abcdef",
            role: userId === "gm" ? "owner" : "player",
        })
        if (userId === "p") player = String(member._id)
        if (userId !== "gm") {
            const char = await Characters.collection.insertOne({
                campaignId: id,
                memberId: String(member._id),
                active: true,
                operation: oid(),
            })
            const live = newToken({ kind: "character", characterId: String(char.insertedId), name: userId }, oid(), 1, at, 1)
            await Tokens.create({ campaignId: id, sceneId, id: live.id, live })
        }
    }
})
it("recupera confirmação perdida só para o autor atual sem repetir auditoria nem conteúdo", async () => {
    const operationId = crypto.randomUUID(),
        params = { id, path: ["commands"] }
    const req = () =>
        new NextRequest("http://localhost/", {
            method: "POST",
            headers: { "If-Match": "1", "X-Operation": operationId, "X-Access-Version": "1" },
            body: JSON.stringify(create),
        })
    await drawingService(params, req(), { id: "p", realUserId: "p" }, true)
    const lookup = async () =>
        (await (await operationResult(new NextRequest("http://localhost/"), { params: Promise.resolve({ id, operationId }) })).json()).data
            .result
    expect(await lookup()).toEqual({ kind: "drawings", revision: 1 })
    expect((await drawings(req(), { params: Promise.resolve(params) })).status).toBe(200)
    expect(await Drawings.countDocuments({ campaignId: id })).toBe(1)
    expect(m.audit).toHaveBeenCalledOnce()
    m.user = "q"
    expect(await lookup()).toBeNull()
    m.user = "p"
    await CampaignModel.updateOne({ _id: id }, { $inc: { accessVersion: 1 } })
    expect(await lookup()).toBeNull()
    expect((await drawings(req(), { params: Promise.resolve(params) })).status).toBe(409)
})
function call(body?: unknown, path = body ? ["commands"] : [], operation = crypto.randomUUID(), version = 1, reason?: string) {
    const handler = path[0] === "gestures" || path[0] === "focus" ? (body ? postTool : getTool) : drawings
    return handler(
        new NextRequest("http://localhost/", {
            method: body ? "POST" : "GET",
            body: JSON.stringify(body),
            headers: {
                "X-Operation": operation,
                "If-Match": String(version),
                "X-Access-Version": "1",
                ...(reason ? { "X-Sync-Reason": reason, "X-Sync-Proof": recoveryProof(id, m.user) ?? "" } : {}),
            },
        }),
        { params: Promise.resolve({ id, path }) },
    )
}
it("recarrega medida fixada para outro participante e registra uma operação por UUID", async () => {
    const options = { mode: "path" as const, angle: 60, width: 3, range: 0, snap: true }
    const measure = newShape("measure", [at, { x: 20, y: 20 }, { x: 50, y: 30 }], { options })!
    const op = crypto.randomUUID()
    for (let i = 0; i < 2; i++) expect((await call({ action: "create", shape: measure }, undefined, op)).status).toBe(200)
    m.user = "q"
    const [item] = (await (await call()).json()).data.items
    expect(item).toMatchObject({ shape: measure, author: player, revision: 1 })
    expect(await DrawingOps.countDocuments({ campaignId: id })).toBe(1)
    expect(m.audit).toHaveBeenCalledOnce()
    expect((await call({ action: "delete", id: item.id, revision: 1 })).status).toBe(403)
    expect(newShape("measure", Array(129).fill(at), { options })).toBeNull()
})
it("separa o HTTP por tamanho do que veio da sala sem resposta, com um desfecho por pedido (DND-108)", async () => {
    collect()
    const names = ["http", "oversize", "fallback", "ws"],
        ends = ["confirmed", "resent", "discarded", "failed"]
    const count = () => ({
        ...Object.fromEntries(names.map((transport) => [transport, published("dndicas_campaign_sync_commands_total", { transport })])),
        ...Object.fromEntries(ends.map((outcome) => [outcome, published("dndicas_campaign_sync_recoveries_total", { outcome })])),
    })
    const before = count()
    const gained = () => Object.fromEntries(Object.entries(count()).map(([key, value]) => [key, value - before[key]!]).filter(([, value]) => value))
    const lookup = async (operationId: string) =>
        (await (await operationResult(new NextRequest("http://localhost/", { headers: { "X-Sync-Reason": "fallback", "X-Sync-Proof": recoveryProof(id, m.user)! } }), { params: Promise.resolve({ id, operationId }) })).json()).data.result
    const post = (reason?: string, operation = crypto.randomUUID(), version = 1) => call(create, undefined, operation, version, reason)
    expect((await post("oversize")).status).toBe(200)
    // Um valor desconhecido não vira rótulo.
    expect((await post("minha-campanha")).status).toBe(200)
    expect(gained()).toEqual({ oversize: 1, http: 1 })
    // A sala não respondeu e o comando não tinha valido: vale no reenvio, e consultar de novo não conta outra vez.
    const resent = crypto.randomUUID()
    expect(await lookup(resent)).toBeNull()
    expect((await post("fallback", resent)).status).toBe(200)
    expect(await lookup(resent)).toMatchObject({ kind: "drawings" })
    expect(gained()).toEqual({ oversize: 1, http: 1, fallback: 1, resent: 1 })
    // Já tinha valido: a consulta basta, e nada é reenviado.
    const confirmed = crypto.randomUUID()
    expect((await post(undefined, confirmed)).status).toBe(200)
    for (let i = 0; i < 2; i++) expect(await lookup(confirmed)).toMatchObject({ kind: "drawings" })
    expect(gained()).toEqual({ oversize: 1, http: 2, fallback: 1, resent: 1, confirmed: 1 })
    // A mesa mudou enquanto a sala estava fora: o pendente é descartado.
    expect((await post("fallback", crypto.randomUUID(), 9)).status).toBe(409)
    expect(gained()).toEqual({ oversize: 1, http: 2, fallback: 1, resent: 1, confirmed: 1, discarded: 1 })
})
describe("o comando que a sala não respondeu, da queda até o coletor (DND-108)", () => {
    const ends = ["confirmed", "resent", "discarded", "failed"]
    const count = () => Object.fromEntries(ends.map((outcome) => [outcome, published("dndicas_campaign_sync_recoveries_total", { outcome })]))
    /** A mesa do jogador e o transporte simulado até as rotas reais. `network`: a chamada nem chega ao servidor. `deaf`: chega, e a resposta se perde. */
    async function setup() {
        collect()
        const { TableSession } = await import("@/features/campaigns/table/realtime/session")
        const { QueryClient } = await import("@tanstack/react-query")
        const { api } = await import("@/lib/api")
        const wire = { network: true, before: vi.fn<(method: string) => Promise<void>>(async () => {}), deaf: false }
        const reach = async (method: string, run: () => Promise<Response>) => {
            await wire.before(method)
            if (!wire.network) throw Object.assign(Error("Sem rede"), { isAxiosError: true })
            const response = await run()
            if (wire.deaf) throw Object.assign(Error("Resposta perdida"), { isAxiosError: true })
            if (!response.ok) throw Object.assign(Error("Recusa"), { isAxiosError: true, response: { status: response.status } })
            return { data: await response.json() }
        }
        const request = (url: string, method: string, headers?: unknown, body?: unknown) => new NextRequest(`http://localhost${url}`, { method, headers: headers as HeadersInit, body: body ? JSON.stringify(body) : undefined })
        const get = vi.spyOn(api, "get").mockImplementation((url, config) =>
            reach("GET", () => operationResult(request(url, "GET", config?.headers), { params: Promise.resolve({ id, operationId: url.split("/").at(-1)!.split("?")[0]! }) })),
        )
        const post = vi.spyOn(api, "post").mockImplementation((url, body, config) => reach("POST", () => {
            const route = url.endsWith("/drawings/commands") ? drawings : url.endsWith("/tokens/commands") ? tableTokens : editTable
            return route(request(url, "POST", config?.headers, body), { params: Promise.resolve({ id, path: ["commands"] }) })
        }))
        const room = new TableSession({ id, me: { userId: "p" }, accessVersion: 1 } as import("@/features/campaigns/types").Campaign, sceneId, 1, new QueryClient(), vi.fn())
        const send = vi.spyOn(room, "send").mockImplementation(() => {})
        const back = () => room.receive({ type: "roster", members: [], proof: recoveryProof(id, "p") } as unknown as Parameters<typeof room.receive>[0])
        back()
        const before = count()
        return {
            wire, get, post, back, send,
            leave: () => room.disconnect(),
            /** Envia pela sala, que cai antes de responder. */
            async drop(operation: string = crypto.randomUUID(), [kind, cmd]: [string, unknown] = ["drawings", create]) {
                const sent = room.command(kind as "drawings", cmd as typeof create, operation)
                room.disconnect()
                return sent.then(() => "ok", (error: Error) => error)
            },
            gained: () => Object.fromEntries(Object.entries(count()).map(([key, value]) => [key, value - before[key]!]).filter(([, value]) => value)),
        }
    }
    afterEach(() => vi.restoreAllMocks())

    it("quem foi removido ou perdeu a permissão tem o comando descartado, sem reenvio", async () => {
        const table = await setup()
        m.allowed = false
        expect(await table.drop()).toBeInstanceOf(Error)
        expect(table.gained()).toEqual({ discarded: 1 })
        m.allowed = true
        table.back()
        await MemberModel.updateOne({ campaignId: id, userId: "p" }, { status: "removed" })
        expect(await table.drop()).toBeInstanceOf(Error)
        expect(table.gained()).toEqual({ discarded: 2 })
        // A recusa é definitiva: não há o que conferir na volta.
        table.get.mockClear()
        table.back()
        expect(table.get).not.toHaveBeenCalled()
        expect(table.post).not.toHaveBeenCalled()
        expect(await Drawings.countDocuments({ campaignId: id })).toBe(0)
    })

    const targets = [{ id: "a".repeat(24), revision: 1 }]
    it.each([
        ["drawings", create],
        ["tokens", { action: "delete", targets }],
        ["group", { action: "delete", targets: [{ type: "token", ...targets[0] }] }],
    ])("a saída entre a consulta e o reenvio também é descarte (%s)", async (kind, cmd) => {
        const table = await setup()
        table.wire.before.mockImplementation(async (method) => void (method === "POST" && (await MemberModel.updateOne({ campaignId: id, userId: "p" }, { status: "removed" }))))
        expect(await table.drop(undefined, [kind, cmd])).toMatchObject({ response: { status: 404 } })
        expect(table.gained()).toEqual({ discarded: 1 })
    })

    it("a falha técnica da consulta é falha, e não descarte, uma vez por comando", async () => {
        const table = await setup()
        m.beforeAuth.mockRejectedValueOnce(new Error("banco fora"))
        expect(await table.drop()).toBeInstanceOf(Error)
        expect(table.gained()).toEqual({ failed: 1 })
        expect(table.post).not.toHaveBeenCalled()
        table.get.mockClear()
        table.back()
        await vi.waitFor(() => expect(table.get.mock.settledResults[0]?.type).toBe("fulfilled"))
        expect(table.gained()).toEqual({ failed: 1 })
    })

    it("sem rede, a falha é contada quando a sala volta, ou confirmada se o comando já tinha valido", async () => {
        const table = await setup()
        table.wire.network = false
        const applied = crypto.randomUUID()
        await drawingService({ id, path: ["commands"] }, new NextRequest("http://localhost/", { method: "POST", headers: { "If-Match": "1", "X-Operation": applied, "X-Access-Version": "1" }, body: JSON.stringify(create) }), { id: "p", realUserId: "p" }, true)
        expect(await table.drop(applied)).toBeInstanceOf(Error)
        // Voltou sem rede: continua pendente para a próxima volta.
        table.back()
        expect(await table.drop()).toBeInstanceOf(Error)
        expect(table.gained()).toEqual({})
        table.wire.network = true
        table.back()
        await vi.waitFor(() => expect(table.gained()).toEqual({ confirmed: 1, failed: 1 }))
        expect(table.post).not.toHaveBeenCalled()
        expect(await Drawings.countDocuments({ campaignId: id })).toBe(1)
    })

    it("o servidor confirma e todas as respostas se perdem: um desfecho só, e a desistência fica à parte", async () => {
        const table = await setup()
        const applied = crypto.randomUUID()
        await drawingService({ id, path: ["commands"] }, new NextRequest("http://localhost/", { method: "POST", headers: { "If-Match": "1", "X-Operation": applied, "X-Access-Version": "1" }, body: JSON.stringify(create) }), { id: "p", realUserId: "p" }, true)
        const gaveUp = published("dndicas_campaign_sync_unsettled_total")
        table.wire.deaf = true
        expect(await table.drop(applied)).toBeInstanceOf(Error)
        expect(table.gained()).toEqual({ confirmed: 1 })
        const lost = () => table.send.mock.calls.map(([message]) => message as { type: string; count: number }).filter(({ type }) => type === "lost")
        for (let i = 1; i <= 3; i++) {
            table.back()
            await vi.waitFor(() => expect(table.get).toHaveBeenCalledTimes(1 + i))
            await vi.waitFor(async () => expect((await Promise.allSettled(table.get.mock.results.map(({ value }) => value))).every(({ status }) => status === "rejected")).toBe(true))
            if (i < 3) table.leave()
        }
        await vi.waitFor(() => expect(lost()).toEqual([{ type: "lost", count: 1 }]))
        // O que a sala faz com o aviso.
        countLost("p", lost()[0]!.count)
        expect(published("dndicas_campaign_sync_unsettled_total")).toBe(gaveUp + 1)
        expect(table.gained()).toEqual({ confirmed: 1 })
        expect(published("dndicas_campaign_sync_recoveries_total", { outcome: "lost" })).toBe(0)
    })

    it("a rede que cai durante o reenvio também é conferida na volta", async () => {
        const table = await setup()
        table.wire.before.mockImplementation(async (method) => void (method === "POST" && (table.wire.network = false)))
        expect(await table.drop()).toBeInstanceOf(Error)
        expect(table.gained()).toEqual({})
        table.wire.network = true
        table.back()
        await vi.waitFor(() => expect(table.gained()).toEqual({ failed: 1 }))
    })

    it("sem sessão, com identificador inválido ou sem declarar o motivo, nada é contado", async () => {
        const table = await setup()
        const ask = (operationId: string, reason?: string) => operationResult(new NextRequest("http://localhost/", { headers: { "X-Sync-Proof": recoveryProof(id, "p")!, ...(reason ? { "X-Sync-Reason": reason } : {}) } }), { params: Promise.resolve({ id, operationId }) })
        expect((await ask("minha-campanha", "fallback")).status).toBe(404)
        m.beforeAuth.mockRejectedValueOnce(new DomainError(401, "Faça login"))
        expect((await ask(crypto.randomUUID(), "fallback")).status).toBe(401)
        m.allowed = false
        expect((await ask(crypto.randomUUID())).status).toBe(403)
        expect(table.gained()).toEqual({})
    })

    const marks = () => countedOutcomes().countDocuments({ _id: { $regex: `:${id}:` } })
    const consult = (proof?: string, operationId: string = crypto.randomUUID()) =>
        operationResult(new NextRequest("http://localhost/", { headers: { "X-Sync-Reason": "fallback", ...(proof ? { "X-Sync-Proof": proof } : {}) } }), { params: Promise.resolve({ id, operationId }) })

    it("só quem a sala já admitiu produz descarte: quem nunca participou não conta nem grava", async () => {
        const table = await setup()
        const mine = recoveryProof(id, "p")!
        m.user = "estranho"
        const [, until, signature] = mine.split(".")
        const forged = [undefined, "", "a.b.c", mine, recoveryProof(oid(), "estranho"), `estranho.${until}.${signature}`, admissionProof(id, "estranho", Date.now() - 25 * 3_600_000)]
        for (const proof of forged) expect((await consult(proof)).status).toBe(404)
        // Pelo reenvio também não.
        expect((await drawings(new NextRequest("http://localhost/", { method: "POST", body: JSON.stringify(create), headers: { "X-Operation": crypto.randomUUID(), "If-Match": "1", "X-Access-Version": "1", "X-Sync-Reason": "fallback", "X-Sync-Proof": mine } }), { params: Promise.resolve({ id, path: ["commands"] }) })).status).toBe(404)
        expect([table.gained(), await marks()]).toEqual([{}, 0])
        // Quem participou e foi removido.
        m.user = "p"
        await MemberModel.updateOne({ campaignId: id, userId: "p" }, { status: "removed" })
        expect((await consult(mine)).status).toBe(404)
        expect([table.gained(), await marks()]).toEqual([{ discarded: 1 }, 1])
    })

    it("limita os desfechos por pessoa e por minuto, sem mudar a resposta", async () => {
        const table = await setup()
        m.user = "insistente"
        const proof = recoveryProof(id, "insistente")
        for (let i = 0; i < RECOVERIES_PER_MINUTE + 5; i++) expect((await consult(proof)).status).toBe(404)
        expect([table.gained(), await marks()]).toEqual([{ discarded: RECOVERIES_PER_MINUTE }, RECOVERIES_PER_MINUTE])
        const now = Date.now()
        vi.spyOn(Date, "now").mockReturnValue(now + 61_000)
        await consult(proof)
        expect(table.gained()).toEqual({ discarded: RECOVERIES_PER_MINUTE + 1 })
    })

    it("com a coleta desligada, consulta e reenvio respondem igual e não gravam marca", async () => {
        const table = await setup()
        const proof = recoveryProof(id, "p")!
        telemetry.configure({ enabled: false })
        try {
            expect(recoveryProof(id, "p")).toBeUndefined()
            const lost = crypto.randomUUID()
            expect((await (await consult(proof, lost)).json()).data).toEqual({ result: null })
            const sent = await drawings(new NextRequest("http://localhost/", { method: "POST", body: JSON.stringify(create), headers: { "X-Operation": lost, "If-Match": "1", "X-Access-Version": "1", "X-Sync-Reason": "fallback", "X-Sync-Proof": proof } }), { params: Promise.resolve({ id, path: ["commands"] }) })
            expect([sent.status, (await sent.json()).data]).toMatchObject([200, { operation: lost }])
            expect((await (await consult(proof, lost)).json()).data).toEqual({ result: { kind: "drawings", revision: 1 } })
            // Nem gasta o limite por minuto da pessoa.
            m.allowed = false
            for (let i = 0; i < RECOVERIES_PER_MINUTE; i++) expect((await consult(proof)).status).toBe(403)
            m.allowed = true
            expect(await marks()).toBe(0)
            // A sala deixa de entregar a prova, e o navegador não guarda nada para conferir.
            table.back()
            table.wire.network = false
            await table.drop()
            table.get.mockClear()
            table.back()
            expect(table.get).not.toHaveBeenCalled()
        } finally {
            collect()
        }
        expect(table.gained()).toEqual({})
        m.allowed = false
        await consult(proof)
        expect(table.gained()).toEqual({ discarded: 1 })
    })

    it("desligar com um comando já na fila cancela a conferência, e o servidor não lê nada por ela", async () => {
        const table = await setup()
        const proof = recoveryProof(id, "p")!
        table.wire.network = false
        expect(await table.drop()).toBeInstanceOf(Error)
        table.wire.network = true
        table.get.mockClear()
        telemetry.configure({ enabled: false })
        const read = vi.spyOn(TableOps, "findOne")
        const recheck = (operationId: string) =>
            operationResult(new NextRequest("http://localhost/", { headers: { "X-Sync-Reason": "recheck", "X-Sync-Proof": proof } }), { params: Promise.resolve({ id, operationId }) })
        try {
            table.back()
            await new Promise((resolve) => setImmediate(resolve))
            expect(table.get).not.toHaveBeenCalled()
            // Uma página que ainda não soube.
            const late = await recheck(crypto.randomUUID())
            expect([late.status, (await late.json()).data]).toEqual([200, { result: null }])
            expect(read).not.toHaveBeenCalled()
            // Sem permissão, a recusa continua.
            m.allowed = false
            expect((await recheck(crypto.randomUUID())).status).toBe(403)
            m.allowed = true
            // A consulta do jogo continua lendo.
            expect((await consult(proof)).status).toBe(200)
            expect(read).toHaveBeenCalledOnce()
        } finally {
            collect()
        }
        // Ligar de novo não ressuscita a fila, nem na próxima volta da sala.
        table.leave()
        table.back()
        await new Promise((resolve) => setImmediate(resolve))
        expect(table.get).not.toHaveBeenCalled()
        expect(table.gained()).toEqual({})
    })

    it("a sala que volta antes de a consulta falhar ainda confere o comando", async () => {
        const table = await setup()
        const held = Promise.withResolvers<void>()
        table.wire.network = false
        table.wire.before.mockImplementationOnce(() => held.promise)
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        try {
            const sent = table.drop()
            await vi.waitFor(() => expect(table.get).toHaveBeenCalledOnce())
            table.back()
            held.resolve()
            expect(await sent).toBeInstanceOf(Error)
            expect(table.get).toHaveBeenCalledOnce()
            table.wire.network = true
            // Sem outra volta da sala.
            await vi.advanceTimersByTimeAsync(5_000)
            expect(table.get).toHaveBeenCalledTimes(2)
        } finally {
            vi.useRealTimers()
        }
        await vi.waitFor(() => expect(table.gained()).toEqual({ failed: 1 }))
    })
})
it("serializa repetições, preserva autoria e nega escrita alheia", async () => {
    collect()
    const op = crypto.randomUUID()
    const count = () => [outcomes("table.draw").ok ?? 0, ...["new", "repeated"].map((kind) => published("dndicas_campaign_sync_commands_total", { transport: "http", kind }))]
    const before = count()
    const responses = await Promise.all([call(create, undefined, op), call(create, undefined, op)])
    expect(responses.map((r) => r.status)).toEqual([200, 200])
    expect(count()).toEqual(before.map((value) => value + 1))
    expect(m.audit).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(m.publish.mock.calls)).not.toContain(shape.text)
    const [item] = (await (await call()).json()).data.items
    expect(item.author).toBe(player)
    // Sem seleção, o jogador assina pelo token do próprio personagem.
    expect(item.authorName).toBe("p")
    const edit = {
        action: "edit",
        id: item.id,
        revision: 1,
        shape: { ...shape, text: "outra" },
    }
    m.user = "q"
    expect((await call(edit)).status).toBe(403)
    expect((await call({ action: "delete", id: item.id, revision: 1 })).status).toBe(403)
    expect((await call({ action: "clear", all: true, revision: 1 })).status).toBe(403)
    m.user = "gm"
    expect((await call(edit)).status).toBe(200)
    expect((await call(edit)).status).toBe(409)
    expect((await call({ action: "clear", all: true, revision: 1 })).status).toBe(409)
    expect(await Drawings.findOne({ sceneId })).toMatchObject({ author: player, authorName: "p" })
    expect((await call({ action: "clear", all: true, revision: 2 })).status).toBe(200)
})
it("assina o desenho do mestre como `mestre` ou pelo token público selecionado, e o do jogador sem controle pelo personagem", async () => {
    const { Tokens } = await import("@/features/campaigns/models/tokens")
    const q = (await Tokens.findOne({ campaignId: id, "live.name": "q" }).lean())!.id
    m.user = "gm"
    expect((await call(create)).status).toBe(200)
    expect((await call({ ...create, as: q })).status).toBe(200)
    m.user = "p"
    expect((await call({ ...create, as: q })).status).toBe(200)
    const names = (await (await call()).json()).data.items.map((d: { authorName?: string }) => d.authorName)
    expect(names).toEqual(["mestre", "q", "p"])
})
it("rejeita falsificação, versão antiga, usuário sem vínculo ou permissão", async () => {
    expect((await call({ ...create, author: "gm" })).status).toBe(400)
    expect((await call(create, undefined, undefined, 2)).status).toBe(409)
    m.user = "admin"
    expect((await call()).status).toBe(404)
    m.allowed = false
    expect((await call()).status).toBe(403)
})
it.each(["remoção", "publicação", "permissão", "identidade"])("bloqueia desenhos se mudar %s depois do snapshot", async (change) => {
    expect((await call(create)).status).toBe(200)
    m.beforeAuth.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
        if (change === "remoção") await MemberModel.updateOne({ _id: player }, { status: "removed" })
        if (change === "publicação") await CampaignModel.updateOne({ _id: id }, { "table.version": 2, "table.activeScene.sceneId": oid() })
        if (change === "permissão") m.allowed = false
        if (change === "identidade") m.user = "q"
    })
    const response = await call()
    expect(response.status).toBe(change === "publicação" ? 409 : change === "permissão" ? 403 : 404)
    expect(await response.text()).not.toContain(shape.text)
})
it("copia e remove na transação da cena e reverte em falha", async () => {
    await call(create)
    const copy = oid()
    const action = (kind: string) =>
        mongoose.connection.transaction(async (s) => {
            await sceneDrawings(id, sceneId, kind, copy, s)
            if (kind === "delete") throw Error("rollback")
        })
    await action("duplicate")
    expect(await Drawings.countDocuments({ campaignId: id })).toBe(2)
    await expect(action("delete")).rejects.toThrow("rollback")
    expect(await Drawings.countDocuments({ sceneId })).toBe(1)
    expect(await DrawingOps.countDocuments({ sceneId })).toBe(1)
    m.user = "gm"
    const response = await DELETE(
        new NextRequest(`http://localhost/api/campaigns/${id}/scenes/${sceneId}`, {
            method: "DELETE",
            headers: { "X-Operation": crypto.randomUUID(), "If-Match": "1", "X-Table-Version": "1" },
        }),
        { params: Promise.resolve({ id, path: [sceneId] }) },
    )
    expect(response.status).toBe(200)
    expect(await Scenes.exists({ _id: sceneId })).toBeNull()
    expect(await Drawings.countDocuments({ sceneId: copy })).toBe(1)
    expect(await DrawingOps.countDocuments({ sceneId })).toBe(0)
    expect(await Drawings.countDocuments({ sceneId })).toBe(0)
})
it("só o mestre centraliza e a revogação bloqueia a entrega", async () => {
    expect((await call({ at }, ["focus"])).status).toBe(403)
    m.user = "gm"
    m.publish.mockClear()
    const { commandId } = (await (await call({ at }, ["focus"])).json()).data
    m.user = "p"
    expect((await (await call(undefined, ["focus", commandId])).json()).data.point).toEqual(at)
    const { session } = (await (await call({ session: "reserve" }, ["gestures"])).json()).data
    expect(
        (
            await call(
                {
                    session,
                    sequence: 1,
                    visual: { kind: "pointer", at, color: "#ffffff" },
                },
                ["gestures"],
            )
        ).status,
    ).toBe(400)
    await call({ session, sequence: 1, visual: { kind: "pointer", at } }, ["gestures"])
    expect(m.publish).not.toHaveBeenCalled()
    m.user = "q"
    expect((await (await call(undefined, ["gestures", player])).json()).data.visual.at).toEqual(at)
    await MemberModel.updateOne({ campaignId: id, userId: "q" }, { status: "removed" })
    expect((await call(undefined, ["gestures", player])).status).toBe(404)
    expect((await call(undefined, ["focus", commandId])).status).toBe(404)
})
it.each(["focus", "gestures"])("revalida campaigns.play antes e durante a entrega de %s", async (kind) => {
    const sender = kind === "focus" ? "gm" : "p"
    m.user = sender
    let target = player
    if (kind === "focus") target = (await (await call({ at }, [kind])).json()).data.commandId
    else {
        const { session } = (await (await call({ session: "reserve" }, [kind])).json()).data
        await call({ session, sequence: 1, visual: { kind: "pointer", at } }, [kind])
    }
    m.user = "q"
    const fetchFrame = async () => (await (await call(undefined, [kind, target])).json()).data
    expect(await fetchFrame()).toBeTruthy()
    m.revoked.add(sender)
    expect(await fetchFrame()).toBeNull()
    m.revoked.clear()
    m.revokeDuringRead = sender
    expect(await fetchFrame()).toBeNull()
    expect(m.revokeDuringRead).toBe("")
    expect(await MemberModel.exists({ campaignId: id, userId: sender, status: "joined" })).toBeTruthy()
    expect(JSON.stringify(m.publish.mock.calls)).not.toContain("realUserId")
})
it("repete reservas antes e depois da gravação sem substituir a outra aba", async () => {
    const post = async (body: unknown) => (await (await call(body, ["gestures"])).json()).data
    const initial = { session: "reserve", requestId: crypto.randomUUID(), retry: true }
    // A primeira transmissão não chegou. A segunda foi aplicada e perdeu a resposta.
    const a = await post(initial)
    expect(a.session).toBeTruthy()
    expect(await post(initial)).toEqual(a)
    const recovery = { ...initial, previous: a.session, requestId: crypto.randomUUID() }
    const resumed = await post(recovery)
    expect(resumed.session).toBeTruthy()
    expect(resumed.session).not.toBe(a.session)
    expect(await post(recovery)).toEqual(resumed)
    const other = { session: "reserve", requestId: crypto.randomUUID() }
    const b = await post(other)
    expect(await post(initial)).toEqual({ rejected: "superseded" })
    expect(await post(recovery)).toEqual({ rejected: "superseded" })
    expect(await post({ ...other, retry: true })).toEqual(b)
})
it("entrega a outro jogador a régua recuperada após expirar o ping da mesma aba", async () => {
    const tab = crypto.randomUUID()
    const post = async (body: unknown) => (await (await call(body, ["gestures"])).json()).data
    const read = async () => (await (await call(undefined, ["gestures", player])).json()).data
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now())
    try {
        const ping = await post({ session: "reserve", requestId: crypto.randomUUID(), order: { tab, generation: 1 } })
        const visual = { kind: "ping", at }
        expect(await post({ session: ping.session, sequence: 1, visual })).toMatchObject({ synced: true })
        m.user = "q"
        expect((await read()).visual).toEqual(visual)
        clock.mockReturnValue(Date.now() + 1600)
        expect(await read()).toBeNull()

        // O primeiro POST da régua se perdeu antes de chegar à rota. Só a repetição chega.
        m.user = "p"
        const retry = await post({ session: "reserve", requestId: crypto.randomUUID(), order: { tab, generation: 2 }, retry: true })
        expect(retry).toEqual({ session: expect.any(String) })
        expect(retry.session).not.toBe(ping.session)
        const ruler = {
            kind: "measure",
            points: [at, { x: 152, y: 85 }],
            options: { mode: "ruler", angle: 60, range: 0, width: 1, snap: false },
        }
        expect(await post({ session: retry.session, sequence: 1, visual: ruler })).toMatchObject({ synced: true })
        m.user = "q"
        expect((await read()).visual).toEqual(ruler)
    } finally {
        clock.mockRestore()
    }
})
it("recusa a resposta perdida de A mesmo após B cancelar e apagar a geometria", async () => {
    const post = async (body: unknown) => (await (await call(body, ["gestures"])).json()).data
    const request = (generation: number) => ({
        session: "reserve",
        requestId: crypto.randomUUID(),
        order: { tab: crypto.randomUUID(), generation },
    })
    const a = request(9),
        b = request(1)
    const lost = await post(a)
    expect(lost.session).toBeTruthy()
    const active = await post(b)
    expect((await post({ session: active.session, sequence: 1, visual: { kind: "pointer", at } })).synced).toBe(true)
    expect((await post({ session: active.session, sequence: 2 })).synced).toBe(true)
    for (const body of [a, b]) expect(await post({ ...body, retry: true })).toEqual({ rejected: "superseded" })
    expect((await post({ session: lost.session, sequence: 1, visual: { kind: "pointer", at } })).rejected).toBe("superseded")
    m.user = "q"
    expect((await (await call(undefined, ["gestures", player])).json()).data).toBeNull()
})
it("a recuperação da aba A não substitui a reserva mais recente da aba B", async () => {
    const post = async (body: unknown) => (await (await call(body, ["gestures"])).json()).data
    const a = await post({ session: "reserve" })
    await post({ session: a.session, sequence: 1, visual: { kind: "pointer", at } })
    const b = await post({ session: "reserve" })
    expect(await post({ session: "reserve", previous: a.session })).toEqual({ rejected: "superseded" })
    const refreshed = await post({ session: "reserve", previous: b.session })
    expect(refreshed.session).toBeTruthy()
    expect(refreshed.session).not.toBe(b.session)
})
it("mantém gravação em falha de entrega e recupera o canal", async () => {
    // Uma expiração de gesto de outra campanha pode emitir antes do desenho.
    let fail = true
    m.publish.mockImplementation(async (_channels, _event, payload) => {
        if (fail && payload.campaignId === id) {
            fail = false
            throw Error("marcador-privado")
        }
    })
    expect((await (await call(create)).json()).data.synced).toBe(false)
    expect((await (await call(create)).json()).data.synced).toBe(true)
    expect(await Drawings.countDocuments({ sceneId })).toBe(2)
})
