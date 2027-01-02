import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"

/** Narrador com o OpenCode: sem ferramentas da AI SDK, MCP conferido antes, sessão `narrator` e token de turno. */

process.env.AUTH_SECRET ||= "segredo-de-teste-do-maddox"

const requests: Record<string, unknown>[] = []
const hidden = "O sineiro trabalha para o barão."
const paraphrase = "Quem toca os sinos serve ao barão."
const decisions: string[] = []
let search: (() => Promise<void>) | undefined
let leak = false
vi.mock("@/lib/ai/catalog", () => ({ listAiModels: async () => [{ id: "anthropic/claude", contextWindow: 64000 }] }))
const ensureMaddoxMcp = vi.fn(async () => undefined)
const ensureMaddoxSession = vi.fn<(input: Record<string, unknown>) => Promise<string>>(async () => "ses_narrador")

vi.mock("@/features/maddox/server/settings", () => ({
    loadMaddoxSettings: vi.fn(async () => ({
        settings: {
            enabled: true,
            main: { provider: "opencode", model: "anthropic/claude", agent: "maddox", variant: null, temperature: null, maxOutputTokens: null },
            // DND-32: o Flexível tem modelo próprio; os demais níveis usam o padrão acima.
            rigorModels: { main: [{ rigor: "flexivel", provider: "opencode", model: "openai/gpt-5", agent: "mestre", variant: "high" }], interviewer: [] },
            instructions: "Você é Maddox.",
            avatar: { url: null },
            opencode: { deleteOnCampaignEnd: true, directory: null, mcpUrl: null },
            jev: {},
        },
        isDefault: false,
        updatedAt: null,
    })),
}))
vi.mock("@/features/ai/server/settings", () => ({ availability: vi.fn(async () => ({ available: true, reason: null })) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/features/maddox/server/opencode-mcp", () => ({ ensureMaddoxMcp }))
vi.mock("@/features/maddox/server/opencode-sessions", () => ({ ensureMaddoxSession }))
vi.mock("@/lib/ai/stream", () => ({
    generateAiText: async ({ prompt }: { prompt: string }) => {
        decisions.push(prompt)
        return { text: prompt.includes(hidden) && prompt.includes(paraphrase) ? "RECUSAR" : "LIBERAR" }
    },
    streamAi: async function* (request: Record<string, unknown>) {
        requests.push(request)
        await search?.()
        if (leak) yield { type: "delta", text: paraphrase }
        yield { type: "tool", id: "t1", name: "dndicas-maddox_save_npc", state: "running" }
        yield { type: "tool", id: "t1", name: "dndicas-maddox_save_npc", state: "done" }
        yield { type: "delta", text: "A névoa " }
        yield { type: "delta", text: "sobe." }
        yield { type: "done", finishReason: "stop", usage: {}, durationMs: 1 }
    },
}))

vi.mock("@/features/engramind/server/campaign-memories", async () => (await import("../../helpers/campaign-memories-mock")).campaignMemoriesModule)

const { MaddoxCampaignModel } = await import("@/features/maddox/models")
const { aiMaddoxMaster } = await import("@/features/maddox/server/narrator")
const { verifyMaddoxTurnToken } = await import("@/features/maddox/server/master-turn-token")

let mongo: MongoMemoryServer

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_narrator_opencode_test" })
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
})

beforeEach(() => {
    search = undefined
    leak = false
    decisions.length = 0
    requests.length = 0
    ensureMaddoxMcp.mockClear()
    ensureMaddoxSession.mockClear()
})

describe("Maddox narrador no OpenCode", () => {
    it("confere a memória privada consultada só no turno anterior da sessão", async () => {
        const { versions } = await import("@/features/maddox/models/maddox-plan")
        const { enqueueMaddoxJob } = await import("@/features/maddox/server/game-live")
        const { runMaddoxTool, MADDOX_NARRATOR_TOOLS } = await import("@/features/maddox/server/master-tools")
        const { campaignMemoriesModule } = await import("../../helpers/campaign-memories-mock")
        const { MADDOX_NARRATOR_INDEX_ITEMS } = await import("@/features/maddox/constants")
        const revision = crypto.randomUUID()
        const c = await MaddoxCampaignModel.create({ name: "Brumas", ownerId: "u1", rigor: "narrativo", setting: "Porto.",
            plan: { revision, current: revision, original: revision, agreements: [], source: "cenário", confirmed: Date.now() } })
        const campaignId = String(c._id)
        await versions().insertOne({ _id: revision, campaignId, opening: "Porto.", agreements: [], source: "cenário",
            content: { story: null, arcs: [], paths: [], nodes: [], currentNodeId: null } })
        await campaignMemoriesModule.saveCampaignMemory(campaignId, { kind: "fato", title: "Campanário", text: hidden, visibility: "master" })
        for (let i = 0; i < MADDOX_NARRATOR_INDEX_ITEMS; i++)
            await campaignMemoriesModule.saveCampaignMemory(campaignId, { kind: "fato", title: `Dia ${i}`, text: "Chuva", visibility: "players" })
        const deltas: string[] = []
        let found: unknown
        let rejected = false
        for (const turnNumber of [1, 2]) {
            await enqueueMaddoxJob(campaignId, "narração", async ({ jobId }) => {
                search = turnNumber === 1 ? async () => {
                    found = await runMaddoxTool(MADDOX_NARRATOR_TOOLS.find(t => t.name === "search_memories")!,
                        { campaignId: c._id, jobId, turnNumber }, { query: "Campanário" })
                } : undefined
                leak = turnNumber === 2
                try {
                    await aiMaddoxMaster.narrate({ campaignId, jobId, turnNumber, declarations: [] },
                        { delta: text => deltas.push(text), tool: () => undefined })
                } catch (error) { rejected = turnNumber === 2 && error instanceof Error && error.message.includes("sigilo") }
            }, { kind: "narration", turnNumber, round: 0 })
        }
        expect(JSON.stringify(found)).toContain(hidden)
        expect(requests.map(r => r.opencodeSessionId)).toEqual(["ses_narrador", "ses_narrador"])
        expect(JSON.stringify(requests)).not.toContain(hidden)
        expect(decisions[1]).toContain(hidden)
        expect(rejected).toBe(true)
        expect(deltas.join("")).toBe("A névoa sobe.")
    })
    it("confere o MCP, usa a sessão do narrador e passa o token de turno nas instruções; o texto chega ao vivo", async () => {
        const campaign = await MaddoxCampaignModel.create({ name: "Brumas", ownerId: "u1", rigor: "narrativo", setting: "Porto." })
        const deltas: string[] = []
        const tools: boolean[] = []
        const content = await aiMaddoxMaster.narrate({ campaignId: String(campaign._id), jobId: "job-1", turnNumber: 1, declarations: [] }, { delta: (text) => deltas.push(text), tool: (running) => tools.push(running) })
        expect(content).toBe("A névoa sobe.")
        expect(deltas.join("")).toBe("A névoa sobe.")
        expect(tools.slice(0, 2)).toEqual([true, false])
        expect(tools.at(-1)).toBe(false)
        expect(ensureMaddoxMcp).toHaveBeenCalledTimes(1)
        expect(ensureMaddoxSession).toHaveBeenCalledWith(expect.objectContaining({ campaignId: String(campaign._id), purpose: "narrator", agent: "maddox", model: "anthropic/claude", variant: null }))
        const request = requests[0]!
        expect(request).toMatchObject({ provider: "opencode", opencodeSessionId: "ses_narrador", consumption: { origin: "maddox-narration", subject: String(campaign._id) } })
        expect(request).not.toHaveProperty("tools")
        const token = /exatamente com este valor: `([^`]+)`/.exec(String(request.instructions))?.[1]
        expect(verifyMaddoxTurnToken(token)).toMatchObject({ campaignId: String(campaign._id), jobId: "job-1", turnNumber: 1 })
        expect(String(request.prompt)).toContain("Abertura da campanha")
    })

    it("campanha com modelo próprio para o rigor (DND-32): a sessão do narrador e a geração usam o do nível", async () => {
        const campaign = await MaddoxCampaignModel.create({ name: "Brumas", ownerId: "u1", rigor: "flexivel", setting: "Porto." })
        await aiMaddoxMaster.narrate({ campaignId: String(campaign._id), jobId: "job-rigor", turnNumber: 1, declarations: [] }, { delta: () => undefined, tool: () => undefined })
        expect(ensureMaddoxSession).toHaveBeenCalledWith(expect.objectContaining({ purpose: "narrator", agent: "mestre", model: "openai/gpt-5", variant: "high" }))
        expect(requests[0]).toMatchObject({ provider: "opencode", model: "openai/gpt-5" })
    })

    it("MCP indisponível impede a narração (o motor marca a falha e tenta de novo depois)", async () => {
        const campaign = await MaddoxCampaignModel.create({ name: "Brumas", ownerId: "u1", rigor: "narrativo" })
        const { DomainError } = await import("@/lib/api/route")
        ensureMaddoxMcp.mockRejectedValueOnce(new DomainError(409, "O MCP do Maddox não está conectado no OpenCode.", "MADDOX_UNAVAILABLE"))
        await expect(aiMaddoxMaster.narrate({ campaignId: String(campaign._id), jobId: "job-2", turnNumber: 1, declarations: [] }, { delta: () => undefined, tool: () => undefined })).rejects.toMatchObject({ code: "MADDOX_UNAVAILABLE" })
        expect(requests).toHaveLength(0)
    })

    it("geração abortada pelo teto de duração nunca devolve o texto parcial como narração", async () => {
        const campaign = await MaddoxCampaignModel.create({ name: "Brumas", ownerId: "u1", rigor: "narrativo" })
        const controller = new AbortController()
        controller.abort()
        await expect(aiMaddoxMaster.narrate({ campaignId: String(campaign._id), jobId: "job-3", turnNumber: 1, declarations: [], signal: controller.signal }, { delta: () => undefined, tool: () => undefined })).rejects.toThrow("O Maddox demorou demais para responder.")
        expect(requests[0]).toMatchObject({ signal: controller.signal })
    })
})
