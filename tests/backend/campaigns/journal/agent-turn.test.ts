import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { OpexMessage, OpexSession } from "@/lib/db/models/Opex"
import { JOURNAL_REDACTED_TEXT } from "@/features/campaigns/server/journal/agent-refs"

/** Turno real do agente do diário pela rota (DND-102): só o modelo de IA, o título e o Pusher são simulados. */

const U = vi.hoisted(() => ({ gm: "c00000000000000000000001", A: "c00000000000000000000002" }))
const m = vi.hoisted(() => ({ streamText: vi.fn(), title: vi.fn(async (..._args: unknown[]) => undefined) }))
const PERMISSIONS = vi.hoisted(() => ["campaigns.play", "campaigns.journal.agent"])

vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), streamText: m.streamText }))
vi.mock("@/lib/ai/stream", () => ({
    prepareModel: vi.fn(async () => ({ model: {}, apiKeyId: null, takeStepCost: () => null, dispose: async () => undefined })),
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/db")>()), dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/opex-agent/server/titler", () => ({ refreshSessionTitle: m.title }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async () => ({ id: U.A, name: "Ana", role: "user", permissions: PERMISSIONS }),
}))
vi.mock("@/features/opex-agent/server/scope", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/opex-agent/server/scope")>()),
    loadActor: vi.fn(async (id: string) => ({ id, name: "Ana", role: "user", permissions: PERMISSIONS })),
}))
vi.mock("@/features/opex-agent/server/settings", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/opex-agent/server/settings")>()),
    loadOpexSettings: vi.fn(async () => ({
        settings: { instructions: "", disabledTools: [], confirmationOverrides: {}, files: {}, anonymous: { enabled: false }, main: { provider: "openai", model: "teste", variant: null, temperature: null, maxOutputTokens: null }, title: {} },
    })),
    opexAvailability: vi.fn(async () => ({ available: true, reason: null })),
}))

import { journalAgentRoute } from "@/features/campaigns/server/journal/agent-route"

type Tools = Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>
interface TurnOptions {
    tools: Tools
    messages: unknown[]
    abortSignal: AbortSignal
}

let db: MongoMemoryReplSet
let id: string, a: string, clue: string

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
}, 30000)

beforeEach(async () => {
    vi.clearAllMocks()
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: U.gm }))._id)
    const members = await MemberModel.create([U.gm, U.A].map((userId) => ({ userId, campaignId: id, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })))
    a = String(members[1]!._id)
    const content = { status: null, title: "Pista rubra", body: "O punhal está no poço.", tags: [], relations: [], attachments: [], subject: null, sources: [], timeline: null, search: "pista rubra\no punhal esta no poco." }
    const doc = await JournalEntries.create({ campaignId: id, kind: "reference", draft: content, publication: { ...content, kind: "reference", version: 1, publishedAt: new Date() }, visibility: { mode: "members", memberIds: [a] }, createdBy: U.gm, updatedBy: U.gm, operation: crypto.randomUUID() })
    clue = String(doc._id)
})

const revoke = () => JournalEntries.updateOne({ _id: clue }, { $set: { "visibility.mode": "master", "visibility.memberIds": [] } })

function call(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
    const req = new NextRequest(`http://localhost/api/campaigns/${id}/journal/agent/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json" }, signal })
    return journalAgentRoute(req, { params: Promise.resolve({ id, path: path.split("/") }) as never })
}

async function data(response: Promise<Response>) {
    const res = await response
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBeLessThan(300)
    return json.data
}

/** Um turno do modelo simulado: opcionalmente lê a pista, espera o portão e responde. */
function model(options: { read?: boolean; text: string; gate?: Promise<void> }) {
    m.streamText.mockImplementationOnce(({ tools, abortSignal }: TurnOptions) => ({
        fullStream: (async function* () {
            if (options.read) {
                const call = { toolCallId: "t1", toolName: "get_campaign_journal_entry", input: { id: clue } }
                yield { type: "tool-call", ...call }
                const output = await tools.get_campaign_journal_entry!.execute(call.input, { toolCallId: "t1", messages: [], abortSignal })
                yield { type: "tool-result", ...call, output }
            }
            yield { type: "text-delta", text: "Lendo. " }
            await options.gate
            if (abortSignal.aborted) return void (yield { type: "abort" })
            yield { type: "text-delta", text: options.text }
            yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
        })(),
        responseMessages: Promise.resolve([{ role: "assistant", content: options.text }]),
    }))
}

async function ask(sessionId: string, text: string) {
    await data(call(`sessions/${sessionId}/messages`, "POST", { text }))
}
const settled = (sessionId: string, count: number) =>
    vi.waitFor(async () => {
        expect(await OpexMessage.countDocuments({ sessionId: new mongoose.Types.ObjectId(sessionId) })).toBe(count)
        expect((await OpexSession.findById(sessionId).lean())!.status).not.toBe("running")
    }, 8000)

describe("revogação de fonte na conversa", () => {
    it("a reformulação sem nova consulta herda a fonte: some da conversa, da lista e do histórico do modelo", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ read: true, text: "O punhal está no poço." })
        await ask(session, "Qual a pista?")
        await settled(session, 2)
        model({ text: "Em outras palavras: a arma está no poço." })
        await ask(session, "Reformule.")
        await settled(session, 4)
        const last = await OpexMessage.findOne({ sessionId: new mongoose.Types.ObjectId(session) }).sort({ seq: -1 }).lean()
        expect(last!.journalRefs!.entries).toEqual([clue])
        expect((m.title.mock.lastCall![2] as { journalRefs: { entries: string[] } }).journalRefs.entries).toEqual([clue])
        await OpexSession.updateOne({ _id: session }, { $set: { title: "Punhal no poço", titleSource: "auto", summary: "O punhal está no poço.", journalRefs: { entries: [clue], notes: [], recordings: [] } } })
        expect(JSON.stringify(await data(call("sessions")))).toContain("Punhal no poço")

        await revoke()
        // A lista vem antes do detalhe: já sai sem o título e o resumo derivados da fonte.
        expect(JSON.stringify(await data(call("sessions")))).not.toMatch(/poço/i)
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages.filter((item: { role: string }) => item.role === "assistant").map((item: { text: string }) => item.text)).toEqual([JOURNAL_REDACTED_TEXT, JOURNAL_REDACTED_TEXT])
        expect(JSON.stringify(detail)).not.toMatch(/poço/i)

        model({ text: "Não encontrei isso no diário da campanha." })
        await ask(session, "E agora?")
        await settled(session, 6)
        expect(JSON.stringify((m.streamText.mock.lastCall![0] as TurnOptions).messages)).not.toMatch(/poço/i)
        // O turno novo não depende da fonte perdida: continua legível.
        expect((await data(call(`sessions/${session}`))).messages.at(-1).text).toContain("Não encontrei isso")
    }, 30000)

    it("fonte revogada com a geração em andamento: stream e retrato param de entregar e o turno é interrompido", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        let release = () => {}
        model({ read: true, text: "O punhal está no fundo do poço.", gate: new Promise<void>((resolve) => (release = resolve)) })
        await ask(session, "Qual a pista?")
        const abort = new AbortController()
        const read = async (signal: AbortSignal) => {
            const reader = (await call(`sessions/${session}/stream`, "GET", undefined, signal)).body!.getReader()
            const seen = { text: "" }
            const done = (async () => {
                for (;;) {
                    const chunk = await reader.read()
                    if (chunk.done) return
                    seen.text += new TextDecoder().decode(chunk.value)
                }
            })()
            return { seen, done }
        }
        const first = await read(abort.signal)
        await vi.waitFor(() => expect(first.seen.text).toContain("Lendo."), 8000)

        await revoke()
        // Quem reconecta depois da revogação não recebe o retrato com o resultado da ferramenta.
        const second = await read(abort.signal)
        await vi.waitFor(() => expect(second.seen.text).toContain("snapshot"), 8000)
        expect(second.seen.text).not.toMatch(/poço|Lendo/)
        release()
        await settled(session, 2)
        await vi.waitFor(() => expect(first.seen.text).toContain("turn-end"), 8000)
        expect(first.seen.text).not.toContain("fundo do poço")
        abort.abort()
        await Promise.all([first.done, second.done])
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages[1]).toMatchObject({ status: "interrupted", text: JOURNAL_REDACTED_TEXT })
        expect(JSON.stringify(detail)).not.toMatch(/poço/i)
    }, 30000)

    it("perder o vínculo fecha o stream aberto antes da próxima linha", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        let release = () => {}
        model({ text: "Resposta final.", gate: new Promise<void>((resolve) => (release = resolve)) })
        await ask(session, "Oi")
        const reader = (await call(`sessions/${session}/stream`)).body!.getReader()
        let text = new TextDecoder().decode((await reader.read()).value)
        await MemberModel.updateOne({ _id: a }, { $set: { status: "removed" } })
        release()
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += new TextDecoder().decode(chunk.value)
        expect(text).not.toContain("Resposta final.")
        await settled(session, 2)
    }, 30000)
})
