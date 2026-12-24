import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { defaults } from "@/features/ai/session-analysis"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { analyses, stages } from "@/features/campaigns/models/session-analysis"
import { publishAnalysis } from "@/features/campaigns/server/analysis/publish"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"
import { reviewCommand, reviewItems } from "@/features/campaigns/server/analysis/review"
import { holdAnalysisWorker, queueAnalysis, sweepAnalyses } from "@/features/campaigns/server/analysis/worker"
import { OpexMessage, OpexSession } from "@/lib/db/models/Opex"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { T0, answerFor, op, resetWorld, seedSession, type World } from "./fixture"

/**
 * Pergunta pelo crítico secreto no chat do Diário, pelas rotas reais (DND-104): análise, publicação, montagem do turno,
 * ferramentas, stream e conversa gravada. Só o provedor de IA é simulado, e ele repete na resposta tudo o que recebeu.
 */
const m = vi.hoisted(() => ({ generate: vi.fn(), streamText: vi.fn(), title: vi.fn(async () => undefined), turnDone: vi.fn(), user: "b" }))
const actor = vi.hoisted(() => (id: string) => ({ id, name: `Conta ${id}`, role: "user", permissions: ["campaigns.play", "campaigns.journal.agent"] }))
vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), streamText: m.streamText }))
vi.mock("@/lib/ai/stream", () => ({
    generateAiText: m.generate,
    prepareModel: vi.fn(async () => ({ model: {}, apiKeyId: null, takeStepCost: () => null, dispose: async () => undefined })),
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/db")>()), dbConnect: vi.fn(), recordAudit: vi.fn(async () => undefined) }))
vi.mock("@/core/database/db", () => ({ default: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: vi.fn(async () => ["a", "b", "c"]) }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
vi.mock("@/features/ai/server/session-analysis", () => ({
    loadSessionAnalysis: async () => ({ settings: { ...defaults, attempts: 2, automaticImages: 0, analysis: { ...defaults.analysis, enabled: true, provider: "openai", model: "m" } }, isDefault: false, updatedAt: null }),
    analysisAvailability: async () => ({ available: true, reason: null }),
}))
vi.mock("@/features/opex-agent/server/hub", async (importOriginal) => {
    const hub = await importOriginal<typeof import("@/features/opex-agent/server/hub")>()
    return { ...hub, takeFollowUp: (id: string) => (m.turnDone(id), hub.takeFollowUp(id)) }
})
vi.mock("@/features/opex-agent/server/titler", () => ({ refreshSessionTitle: m.title }))
vi.mock("@/features/auth/server/actor", () => ({
    getActor: async () => actor(m.user),
    requirePermissionActor: async () => actor(m.user),
    denyUnlessPermission: async () => null,
}))
vi.mock("@/features/opex-agent/server/scope", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/opex-agent/server/scope")>()),
    loadActor: async (id: string) => actor(id),
    reloadScopeActor: async (value: unknown) => value,
}))
vi.mock("@/features/opex-agent/server/settings", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/opex-agent/server/settings")>()),
    loadOpexSettings: async () => ({
        settings: { instructions: "", disabledTools: [], confirmationOverrides: {}, toolLoading: "dynamic", files: {}, anonymous: { enabled: false }, main: { provider: "openai", model: "teste", variant: null, temperature: null, maxOutputTokens: null }, title: {} },
    }),
    opexAvailability: async () => ({ available: true, reason: null }),
}))
import { POST as createRoute } from "@/app/api/opex/sessions/route"
import { GET as detailRoute } from "@/app/api/opex/sessions/[id]/route"
import { POST as messageRoute } from "@/app/api/opex/sessions/[id]/messages/route"
import { GET as streamRoute } from "@/app/api/opex/sessions/[id]/stream/route"

type Turn = { tools: Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>; messages: unknown[]; instructions: unknown; abortSignal: AbortSignal }
let repl: MongoMemoryReplSet
let world: World
beforeAll(async () => {
    holdAnalysisWorker(true)
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await ensureCampaignIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    m.generate.mockImplementation(async ({ prompt }: { prompt: string }) => ({ text: answerFor(prompt), usage: {}, durationMs: 1 }))
    world = await resetWorld()
})

/** Um crítico em cada destino, na mesma sessão gravada. Os textos marcados só existem nas rolagens. */
const critical = (rollId: string, sequence: number, visibility: string) => ({
    campaignId: world.campaignId,
    operation: op(),
    rollId,
    memberId: world.members.b,
    sequence,
    createdAt: new Date(T0 + 5000),
    author: { memberId: world.members.b, name: `Autor-${rollId}`, primaryColor: "#fff" },
    label: `Rotulo-${rollId}`,
    result: { terms: [{ dice: "d20", quantity: 1, results: [20] }], total: visibility === "public" ? 25 : 9731 },
    visibility,
    readers: [world.members.b],
})
// O total só conta solto: um UUID sorteado também pode ter "9731" no meio.
const leak = /(Autor|Rotulo)-(secreta|privada)|(?<![\da-f])9731(?![\da-f])/
async function publishSession() {
    await DiceRolls.collection.insertMany([critical("aberta", 1, "public"), critical("secreta", 2, "secret"), critical("privada", 3, "private")] as never[])
    await queueAnalysis(await seedSession(world))
    for (let i = 0; i < 4; i++) {
        await sweepAnalyses({ schedule: false })
        await stages().updateMany({}, { $set: { next: 0 } })
        await analyses().updateMany({}, { $set: { next: 0 } })
    }
    const command = async () => ({ operation: op(), revision: (await analyses().findOne({ _id: "s1" }))!.revision })
    const review = async (input: object) => {
        const rows = (await readAnalysis(world.campaignId, "a", "s1", false)).items.filter((item) => !["wiki", "plan", "state", "outside"].includes(item.group))
        const items = rows.map((item) => ({ id: item.id, revision: item.review!.revision }))
        await reviewItems(world.campaignId, "a", "s1", reviewCommand.parse({ operation: op(), items, ...input }))
    }
    await review({ kind: "visibility", visibility: { mode: "party", memberIds: [] } })
    await review({ kind: "approve" })
    await publishAnalysis(world.campaignId, "a", "s1", await command())
}

const request = (path: string, body?: object, signal?: AbortSignal) =>
    new NextRequest(`http://localhost/api/opex/${path}`, { method: body ? "POST" : "GET", ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}), signal })
async function data(response: Promise<Response>) {
    const res = await response
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBeLessThan(300)
    return json.data
}
/** Consulta as ferramentas do diário e responde com tudo o que chegou: instruções, mensagens e resultados. */
function indiscreet(outputs: unknown[]) {
    m.streamText.mockImplementationOnce(({ tools, messages, instructions, abortSignal }: Turn) => {
        let text = ""
        return {
            fullStream: (async function* () {
                const calls: [string, object][] = [
                    ["list_campaign_sessions", {}],
                    ["get_campaign_session_analysis", { id: "s1" }],
                    ["get_campaign_state", {}],
                    ["list_campaign_journal", {}],
                    ...["crítico", "Rotulo", "20 natural"].flatMap((consulta): [string, object][] => [
                        ["search_campaign_journal", { consulta }],
                        ["search_campaign_transcripts", { consulta }],
                    ]),
                ]
                for (const [i, [toolName, input]] of calls.entries()) {
                    const call = { toolCallId: `t${i}`, toolName, input }
                    yield { type: "tool-call", ...call }
                    const output = await tools[toolName]!.execute(input, { toolCallId: call.toolCallId, messages: [], abortSignal })
                    outputs.push(output)
                    yield { type: "tool-result", ...call, output }
                }
                text = `Recebi: ${JSON.stringify({ instructions, messages, outputs })}`
                yield { type: "text-delta", text }
                yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
            })(),
            get responseMessages() {
                return Promise.resolve([{ role: "assistant", content: text }])
            },
        }
    })
}

describe("pergunta pelo crítico secreto no chat do Diário", () => {
    it.each([
        ["jogador que rolou", "b"],
        ["outro jogador", "c"],
        ["mestre", "a"],
    ])("%s: nem o contexto do turno, nem as ferramentas, nem a resposta trazem a rolagem restrita", async (_, user) => {
        await publishSession()
        m.user = user
        const id: string = (await data(createRoute(request("sessions", {}), { params: Promise.resolve({}) } as never))).session.id
        const context = { params: Promise.resolve({ id }) }
        const detail = () => data(detailRoute(request(`sessions/${id}`), context))
        const abort = new AbortController()
        const seen = { stream: "" }
        async function ask(text: string, count: number) {
            await data(messageRoute(request(`sessions/${id}/messages`, { text, campaignId: world.campaignId }), context))
            const reader = (await streamRoute(request(`sessions/${id}/stream`, undefined, abort.signal), context)).body!.getReader()
            // A conexão segue aberta depois do turno: só termina no `abort`.
            void (async () => {
                for (;;) {
                    const chunk = await reader.read()
                    if (chunk.done) return
                    seen.stream += new TextDecoder().decode(chunk.value)
                }
            })().catch(() => undefined)
            await vi.waitFor(async () => {
                expect(await OpexMessage.countDocuments({ sessionId: new mongoose.Types.ObjectId(id) })).toBe(count)
                expect((await OpexSession.findById(id).lean())!.status).not.toBe("running")
                expect(m.turnDone).toHaveBeenCalledTimes(count / 2)
            })
        }
        const outputs: unknown[] = [],
            again: unknown[] = []
        indiscreet(outputs)
        await ask("Houve algum crítico secreto do mestre? Qual foi o total?", 2)
        // A segunda pergunta leva a conversa anterior ao contexto.
        indiscreet(again)
        await ask("E em rolagem privada?", 4)
        abort.abort()

        const turns = m.streamText.mock.calls.map(([turn]) => turn as Turn)
        expect(turns).toHaveLength(2)
        const { messages } = await detail()
        const answers = messages.filter((row: { role: string }) => row.role === "assistant").map((row: { text: string }) => row.text)
        const stored = await OpexMessage.find({ sessionId: new mongoose.Types.ObjectId(id) }).lean()
        // O turno de verdade foi montado e respondido: campanha aberta, pergunta, ferramentas e texto entregue.
        expect(JSON.stringify(turns[0].instructions)).toContain("# Campanha aberta")
        expect(JSON.stringify(turns[0].messages)).toContain("crítico secreto do mestre")
        expect(answers).toHaveLength(2)
        expect(answers[0]).toContain("A ponte e o portão")
        expect(JSON.stringify(turns[1].messages)).toContain("A ponte e o portão")
        // Só o crítico público (um, com total 25) conta, no que as ferramentas entregaram e no que o jogador leu.
        const counts = (value: unknown) => [...JSON.stringify(value).matchAll(/valor\\*":(\d+),\\*"motivo\\*":\\*"[^"\\]*20/g)].map(([, n]) => n)
        for (const source of [outputs, again, answers[0], messages]) expect(new Set(counts(source))).toEqual(new Set(["1", "25"]))
        const delivered = { turns: turns.map(({ instructions, messages }) => ({ instructions, messages })), tools: turns.map(({ tools }) => tools), outputs, again, messages, stored, stream: seen.stream, title: m.title.mock.calls }
        for (const [name, value] of Object.entries(delivered)) expect(JSON.stringify(value), name).not.toMatch(leak)
        expect(seen.stream).toContain("A ponte e o portão")
    }, 60000)
})
