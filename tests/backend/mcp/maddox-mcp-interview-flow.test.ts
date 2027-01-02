import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import type { AiStreamEvent } from "@/lib/ai/stream"
import { rpcCall, seedUser, toolOutput } from "./maddox-mcp-helpers"
import { fighterBuild, seedSheetCatalog, setInterviewBuild } from "../maddox/helpers/sheet-catalog"

/**
 * DND-28 — fluxo singleplayer pelo endpoint do MCP, com os serviços reais: entrevista de cenário e de personagem pelo
 * Maddox do servidor (provedor roteirizado), consolidação real (`complete_interview`), início e a abertura como tarefa
 * do mestre no terminal. Só os serviços externos (provedor de IA, Pusher, Engramind, imagens) são simulados.
 */

const auth = vi.hoisted(() => ({ users: new Map<string, { userId: string; permissions: string[] }>() }))
const scripted = vi.hoisted(() => [] as AiStreamEvent[][])
const generateAiText = vi.hoisted(() => vi.fn())

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => undefined) }))
// A ficha D&D conecta pelo `dbConnect` do core: no teste, a conexão já é a do MongoDB em memória.
vi.mock("@/core/database/db", () => ({ default: vi.fn(async () => undefined) }))
vi.mock("@/features/maddox/server/game-presence", () => ({ onlineUserIds: vi.fn(async () => null) }))
vi.mock("@/features/maddox/server/settings", async () => {
    const { DEFAULT_MADDOX_SETTINGS } = await import("@/features/maddox/schemas")
    const settings = { ...DEFAULT_MADDOX_SETTINGS, enabled: true, main: { ...DEFAULT_MADDOX_SETTINGS.main, provider: "gemini", model: "gemini-pro" } }
    return { loadMaddoxSettings: vi.fn(async () => ({ settings, isDefault: false, updatedAt: null })), maddoxAvailability: vi.fn(async () => ({ available: true, reason: null })) }
})
vi.mock("@/features/ai/server/settings", () => ({ availability: vi.fn(async () => ({ available: true, reason: null })) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/lib/ai/jev", () => ({ askJevSystemOne: vi.fn(async () => ({ answers: {} })) }))
vi.mock("@/features/ai/server/image-generator", () => ({ generateAndStoreDndImage: vi.fn(async () => ({ key: "k", url: "/api/upload?key=k", mimeType: "image/png" })) }))
vi.mock("@/features/maddox/server/opencode-sessions", () => ({ ensureMaddoxSession: vi.fn(async () => "ses"), releaseInterviewSession: vi.fn(async () => undefined) }))
vi.mock("@/lib/ai/stream", () => ({
    streamAi: vi.fn(async function* () {
        for (const event of scripted.shift() ?? [{ type: "delta", text: "Olá!" }, { type: "done", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null }, durationMs: 1 }]) yield event
    }),
    generateAiText,
    prepareModel: vi.fn(async () => ({ model: {}, takeStepCost: () => null, dispose: async () => undefined })),
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("ai", () => ({
    dynamicTool: (def: unknown) => def,
    stepCountIs: (count: number) => count,
    streamText: () => {
        const events = scripted.shift() ?? [{ type: "delta", text: "Olá!" }]
        return {
            fullStream: (async function* () {
                for (const event of events) if (event.type === "delta") yield { type: "text-delta", text: event.text }
                yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
            })(),
        }
    },
}))
vi.mock("@/features/engramind/server/campaign-channels", () => ({ provisionCampaignMemoryNetworkSafely: vi.fn(async () => undefined) }))
vi.mock("@/features/engramind/server/campaign-memories", async () => (await import("../../helpers/campaign-memories-mock")).campaignMemoriesModule)
vi.mock("@/features/mcp/server/mcp-auth-service", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/features/mcp/server/mcp-auth-service")>()
    return {
        ...original,
        resolveMcpAuthContext: vi.fn(async (headers: Headers) => {
            const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null
            const found = token ? auth.users.get(token) : null
            return found ? { userId: found.userId, username: null, name: null, email: null, role: "user", permissions: found.permissions } : null
        }),
    }
})

const { campaignMemoriesStore } = await import("../../helpers/campaign-memories-mock")
const route = await import("@/app/api/mcp/maddox/route")
const { MaddoxCampaignMemberModel, MaddoxCampaignMessageModel, MaddoxCampaignModel, MaddoxCharacterModel, MaddoxHarnessTaskModel, MaddoxInterviewModel, MaddoxInterviewScriptModel } = await import("@/features/maddox/models")
const { waitForCampaignIdle } = await import("@/features/maddox/server/game-live")
const { resetHarnessWaiters } = await import("@/features/maddox/server/harness-tasks")
const portraits = await import("@/features/maddox/server/character-portrait")
const { CharacterSheet } = await import("@/features/character-sheets/models/character-sheet")

let mongo: MongoMemoryServer
const TOKEN = "dndicas_mcp_fluxo0000000000000000000000000000000"

const out = async (name: string, args: Record<string, unknown> = {}) => toolOutput((await rpcCall(route.POST, TOKEN, "tools/call", { name, arguments: args })).body)
const done: AiStreamEvent = { type: "done", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null }, durationMs: 1 }
const reply = (text: string): AiStreamEvent[] => [{ type: "delta", text }, done]

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_mcp_interview_flow_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init(), MaddoxInterviewModel.init(), MaddoxInterviewScriptModel.init(), MaddoxCampaignMessageModel.init(), MaddoxHarnessTaskModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
})

beforeEach(async () => {
    campaignMemoriesStore.reset()
    scripted.length = 0
    generateAiText.mockReset()
    await Promise.all([mongoose.connection.collection("users").deleteMany({}), MaddoxCampaignModel.deleteMany({}), MaddoxCampaignMemberModel.deleteMany({}), MaddoxCharacterModel.deleteMany({}), MaddoxInterviewModel.deleteMany({}), MaddoxCampaignMessageModel.deleteMany({}), MaddoxHarnessTaskModel.deleteMany({})])
    await CharacterSheet.deleteMany({})
    const owner = await seedUser("dono")
    auth.users.clear()
    auth.users.set(TOKEN, { userId: owner, permissions: ["maddox.play"] })
})

afterEach(async () => {
    resetHarnessWaiters()
    await portraits.waitForCharacterPortraits()
})

/** Cenário inteiro pelo endpoint (abertura, proposta e consolidação). */
async function scenarioDone(id: string) {
    scripted.push(reply("Bem-vindo! Que mundo você imagina?"))
    await out("start_interview", { campaignId: id, kind: "scenario" })
    scripted.push(reply("Síntese: um porto sombrio. Confirma?\n[[MADDOX_PROPOSTA_DE_CONCLUSAO]]"))
    await out("send_interview_message", { campaignId: id, kind: "scenario", content: "Fantasia sombria num porto." })
    generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo: "Aethra", canone: "", contexto: "Era das brumas", regras: "", tom: "Sombrio" }, openingSituation: "No cais, à noite.", campaignName: null }) })
    expect((await out("complete_interview", { campaignId: id, kind: "scenario" })).error).toBeUndefined()
}

describe("fluxo singleplayer pelo terminal", () => {
    it("rigor com ficha: complete_interview cria a ficha D&D do dono e a vincula ao personagem", async () => {
        const cat = await seedSheetCatalog()
        const created = (await out("create_campaign", { name: "Brumas", rigor: "equilibrado" })) as { id: string }
        const id = created.id
        await scenarioDone(id)

        scripted.push(reply("Quem é o seu personagem?"))
        await out("start_interview", { campaignId: id, kind: "character" })
        scripted.push(reply("Síntese: Lyra, guerreira humana. Confirma?\n[[MADDOX_PROPOSTA_DE_CONCLUSAO]]"))
        await out("send_interview_message", { campaignId: id, kind: "character", content: "Uma guerreira humana." })
        // O card de atributos enviado e as escolhas da ficha gravadas pelo Maddox (como faria a entrevista).
        const interview = (await MaddoxInterviewModel.findOne({ campaignId: id, kind: "character" }).lean())!
        const messages = [...interview.messages]
        const proposal = messages.pop()!
        messages.push({ id: "card-1", role: "maddox", content: "Card.", proposal: false, error: null, abilityScores: { status: "submitted", method: "standard", base: { strength: 15, dexterity: 13, constitution: 14, intelligence: 8, wisdom: 12, charisma: 10 }, prefill: null, bonus: null, reason: null, submittedAt: new Date() }, createdAt: new Date() } as never, proposal)
        await MaddoxInterviewModel.updateOne({ _id: interview._id }, { $set: { messages } })
        await setInterviewBuild({ campaignId: interview.campaignId }, fighterBuild(cat))
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: "Lyra Ventobravo", profile: { identidade: "Humana guerreira" }, sheet: { appearance: "Alta.", history: "Cresceu no porto.", age: "30 anos" } }) })

        const completed = await out("complete_interview", { campaignId: id, kind: "character" })
        expect(completed.error).toBeUndefined()

        const owner = auth.users.get(TOKEN)!.userId
        const character = (await MaddoxCharacterModel.findOne({ campaignId: id, userId: owner }).lean())!
        expect(character.sheetId).toBeTruthy()
        const sheet = (await CharacterSheet.findById(character.sheetId).lean())!
        expect(sheet).toMatchObject({ userId: owner, name: "Lyra Ventobravo", strength: 15, constitution: 14 })
        const mine = (await out("get_my_character", { campaignId: id })) as { ready: boolean; character: { sheetSlug: string | null } }
        expect(mine.ready).toBe(true)
        expect(mine.character.sheetSlug).toBe(sheet.slug)
        // A ficha vinculada é a lida pelo terminal.
        expect(((await out("get_my_sheet", { campaignId: id })) as { sheet: { name: string } }).sheet.name).toBe("Lyra Ventobravo")
    })

    it("cenário e personagem com consolidação real, início e abertura como tarefa do mestre", async () => {
        const created = (await out("create_campaign", { name: "Brumas", rigor: "narrativo" })) as { id: string }
        const id = created.id

        // Cenário: abertura do Maddox do servidor, proposta e consolidação.
        scripted.push(reply("Bem-vindo! Que mundo você imagina?"))
        expect(await out("start_interview", { campaignId: id, kind: "scenario" })).toMatchObject({ error: null, message: { content: expect.stringContaining("Que mundo") } })
        scripted.push(reply("Síntese: um porto sombrio. Confirma?\n[[MADDOX_PROPOSTA_DE_CONCLUSAO]]"))
        await out("send_interview_message", { campaignId: id, kind: "scenario", content: "Fantasia sombria num porto." })
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo: "Aethra", canone: "", contexto: "Era das brumas", regras: "", tom: "Sombrio" }, openingSituation: "No cais, à noite.", campaignName: null }) })
        const scenario = await out("complete_interview", { campaignId: id, kind: "scenario" })
        expect(scenario.error).toBeUndefined()
        const afterScenario = (await MaddoxCampaignModel.findById(id).lean())!
        expect(afterScenario.scenarioInterview?.status).toBe("done")
        expect(afterScenario.setting).toContain("Aethra")
        expect(afterScenario.openingSituation).toBe("No cais, à noite.")

        // Personagem.
        scripted.push(reply("Quem é o seu personagem?"))
        await out("start_interview", { campaignId: id, kind: "character" })
        scripted.push(reply("Síntese: Lyra, ladra élfica. Confirma?\n[[MADDOX_PROPOSTA_DE_CONCLUSAO]]"))
        await out("send_interview_message", { campaignId: id, kind: "character", content: "Uma ladra élfica." })
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: "Lyra Ventobravo", profile: { identidade: "Elfa ladra", origem: "Órfã do porto" }, sheet: null }) })
        await out("complete_interview", { campaignId: id, kind: "character" })
        const mine = (await out("get_my_character", { campaignId: id })) as { ready: boolean; character: { name: string } }
        expect(mine).toMatchObject({ ready: true, character: { name: "Lyra Ventobravo" } })

        // Início: a abertura vira tarefa do terminal, sem geração do servidor.
        expect((await out("start_campaign", { campaignId: id })).error).toBeTruthy()
        const { runs, versions } = await import("@/features/maddox/models/maddox-plan")
        const revision = afterScenario.plan!.revision
        const { EMPTY_PLAN } = await import("@/features/campaigns/plan/commands")
        await versions().insertOne({ _id: revision, campaignId: id, source: "cenário", content: EMPTY_PLAN, agreements: ["SEGREDO-DO-PLANO"], opening: afterScenario.openingSituation })
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "plan.current": revision, "plan.original": revision } })
        await runs().updateOne({ _id: revision }, { $set: { state: "ready" }, $unset: { claim: 1 } })
        const started = await out("start_campaign", { campaignId: id })
        expect(started.error).toBeUndefined()
        let task = null as Record<string, unknown> | null
        for (let attempt = 0; attempt < 100 && !task?.taskId; attempt++) {
            task = await out("get_master_task", { campaignId: id })
            if (!task.taskId) await new Promise((resolve) => setTimeout(resolve, 20))
        }
        expect(task).toMatchObject({ kind: "narration" })
        expect(JSON.stringify(task)).not.toContain("SEGREDO-DO-PLANO")
        expect(String(task!.instructions)).toContain("Aethra")
        await out("submit_narration", { campaignId: id, taskId: task!.taskId, content: "No cais, Lyra Ventobravo ouve o sino do farol. O que você faz?" })
        await waitForCampaignIdle(id)
        const narration = await MaddoxCampaignMessageModel.findOne({ campaignId: id, kind: "narration" }).lean()
        expect(narration?.content).toContain("sino do farol")
        expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.phase).toBe("players")
    })
})
