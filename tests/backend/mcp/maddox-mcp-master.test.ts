import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import { rpcCall, seedUser, toolOutput } from "./maddox-mcp-helpers"

/**
 * DND-28 — o mestre pelo terminal: a narração vira tarefa do harness (lease curto), as ferramentas do narrador exigem
 * `campaignId` + `taskId`, o envio segue a mesa pelo mesmo fluxo do Maddox, a ausência volta a campanha ao servidor e a
 * recuperação expira as tarefas órfãs. A narração do servidor (reversão) usa um `streamText` roteirizado.
 */

const auth = vi.hoisted(() => ({ users: new Map<string, { userId: string; permissions: string[] }>() }))
const script = vi.hoisted(() => [] as string[])
const prepareModel = vi.hoisted(() => vi.fn(async () => ({ model: {}, takeStepCost: () => null, dispose: async () => undefined })))

vi.mock("@/lib/db", () => ({
    dbConnect: vi.fn(async () => undefined),
    recordAudit: vi.fn(async () => undefined),
    AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => undefined) }))
vi.mock("@/features/maddox/server/game-presence", () => ({ onlineUserIds: vi.fn(async () => null) }))
vi.mock("@/features/maddox/server/settings", () => ({
    loadMaddoxSettings: vi.fn(async () => ({
        settings: {
            enabled: true,
            main: { provider: "gemini", model: "gemini-test", agent: null, variant: null, temperature: null, maxOutputTokens: null },
            instructions: "Você é Maddox, o mestre.",
            avatar: { url: null },
            opencode: { deleteOnCampaignEnd: true, directory: null, mcpUrl: null },
            jev: {},
        },
        isDefault: false,
        updatedAt: null,
    })),
    maddoxAvailability: vi.fn(async () => ({ available: true, reason: null })),
}))
vi.mock("@/features/ai/server/settings", () => ({ availability: vi.fn(async () => ({ available: true, reason: null })) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "- Narre sempre com calma.") }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/lib/ai/stream", () => ({ prepareModel, samplingOptions: () => ({}), describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)) }))
vi.mock("ai", () => ({
    dynamicTool: (def: unknown) => def,
    stepCountIs: (count: number) => ({ count }),
    streamText: () => {
        const text = script.shift() ?? "O mundo segue."
        return {
            fullStream: (async function* () {
                yield { type: "start-step" }
                yield { type: "text-delta", text }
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
const { MaddoxCampaignMemberModel, MaddoxCampaignMessageModel, MaddoxCampaignModel, MaddoxCharacterModel, MaddoxHarnessTaskModel, MaddoxNpcModel } = await import("@/features/maddox/models")
const campaigns = await import("@/features/maddox/server/campaigns")
const game = await import("@/features/maddox/server/game")
const { waitForCampaignIdle } = await import("@/features/maddox/server/game-live")
const { resetHarnessWaiters } = await import("@/features/maddox/server/harness-tasks")
const { recoverHarnessTasks } = await import("@/features/maddox/server/harness-recovery")
const { resetMcpPresence } = await import("@/features/maddox/server/mcp-presence")

let mongo: MongoMemoryServer
let owner: string
const TOKEN = "dndicas_mcp_mestre00000000000000000000000000001234"

const call = (name: string, args: Record<string, unknown> = {}) => rpcCall(route.POST, TOKEN, "tools/call", { name, arguments: args })
const out = async (name: string, args: Record<string, unknown> = {}) => toolOutput((await call(name, args)).body)

async function harnessTable(): Promise<string> {
    const created = await campaigns.createCampaign({ name: "Brumas do Norte", rigor: "narrativo" }, owner, { engine: "harness" })
    await MaddoxCampaignModel.updateOne({ _id: created.id }, { $set: { "scenarioInterview.status": "done", setting: "## Universo\nUm porto envolto em névoa.", openingSituation: "O farol do porto se apagou." } })
    const member = await MaddoxCampaignMemberModel.findOne({ campaignId: created.id, userId: owner }).lean()
    const character = await MaddoxCharacterModel.create({ campaignId: created.id, memberId: member!._id, userId: owner, name: "Lyra", profile: { capacidades: "Arqueira." }, interview: { status: "done", scriptVersion: 0 } })
    await MaddoxCampaignMemberModel.updateOne({ _id: member!._id }, { $set: { characterId: character._id } })
    return created.id
}

/** Espera a tarefa do mestre aparecer (o job da fila a cria em segundo plano). */
async function openTask(campaignId: string) {
    for (let attempt = 0; attempt < 200; attempt++) {
        const task = await MaddoxHarnessTaskModel.findOne({ campaignId, status: { $in: ["pending", "leased"] } }).lean()
        if (task) return task
        await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error("a tarefa do mestre não apareceu")
}

const narrations = (campaignId: string) => MaddoxCampaignMessageModel.find({ campaignId, kind: "narration" }).sort({ _id: 1 }).lean<{ content: string; turnNumber: number }[]>()

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_mcp_master_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init(), MaddoxCampaignMessageModel.init(), MaddoxNpcModel.init(), MaddoxHarnessTaskModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
}, 30_000)

beforeEach(async () => {
    campaignMemoriesStore.reset()
    resetMcpPresence()
    script.length = 0
    await Promise.all([
        mongoose.connection.collection("users").deleteMany({}),
        MaddoxCampaignModel.deleteMany({}),
        MaddoxCampaignMemberModel.deleteMany({}),
        MaddoxCharacterModel.deleteMany({}),
        MaddoxCampaignMessageModel.deleteMany({}),
        MaddoxNpcModel.deleteMany({}),
        MaddoxHarnessTaskModel.deleteMany({}),
    ])
    owner = await seedUser("dono")
    auth.users.clear()
    auth.users.set(TOKEN, { userId: owner, permissions: ["maddox.play"] })
})

afterEach(() => resetHarnessWaiters())

describe("tarefa do mestre pelo terminal", () => {
    it("abertura: lease, ferramentas com campaignId + taskId, TOOL_NOT_AVAILABLE, envio e TASK_EXPIRED no taskId antigo", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)

        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string; kind: string; tools: string[]; instructions: string; submitWith: string }
        expect(task.kind).toBe("narration")
        expect(task.submitWith).toBe("submit_narration")
        expect(task.instructions).toContain("taskId")
        expect(task.tools).toEqual(expect.arrayContaining(["update_campaign_state", "save_npc"]))
        expect(task.tools).not.toContain("request_check")

        // Outro terminal não arrenda a mesma tarefa.
        expect((await out("get_master_task", { campaignId: id })).error).toMatchObject({ code: "MASTER_TASK_TAKEN" })
        // Ferramenta do narrador sem taskId: recusada na validação.
        const missing = await call("update_campaign_state", { campaignId: id, scene: "Cais" })
        expect(missing.body.result?.isError ?? Boolean(missing.body.error)).toBe(true)
        // Ferramenta fora da tarefa (narrativo não pede testes).
        expect((await out("request_check", { campaignId: id, taskId: task.taskId, personagem: "Lyra", tipo: "atributo", atributo: "Força", cd: 10, motivo: "Empurrar a porta" })).error).toMatchObject({ code: "TOOL_NOT_AVAILABLE" })

        const saved = await out("save_npc", { campaignId: id, taskId: task.taskId, name: "Bartolomeu", publicDescription: "Faroleiro idoso.", masterNotes: "Apagou o farol.", visibility: "players" })
        expect(saved.error).toBeUndefined()

        const sent = await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "A névoa cobre o cais. **Bartolomeu** acena. O que vocês fazem?" })
        expect(sent).toMatchObject({ ok: true, kind: "narration" })
        await waitForCampaignIdle(id)

        expect((await narrations(id)).map((item) => item.content)).toEqual([expect.stringContaining("Bartolomeu")])
        expect(await MaddoxNpcModel.countDocuments({ campaignId: id, name: "Bartolomeu" })).toBe(1)
        const campaign = await MaddoxCampaignModel.findById(id).lean()
        expect(campaign?.turn?.phase).toBe("players")
        expect((await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "De novo" })).error).toMatchObject({ code: "TASK_EXPIRED" })
        expect((await out("get_master_task", { campaignId: id })).error).toMatchObject({ code: "NO_MASTER_TASK" })
    })

    it("declaração pelo terminal fecha o turno; lease vencido libera a tarefa para outro terminal e o taskId antigo expira", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const first = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        await out("submit_narration", { campaignId: id, taskId: first.taskId, content: "O farol está apagado." })
        await waitForCampaignIdle(id)

        const declared = await out("declare_action", { campaignId: id, content: "Lyra sobe a escada do farol." })
        expect(declared.error).toBeUndefined()
        await openTask(id)
        const leased = (await out("get_master_task", { campaignId: id })) as { taskId: string; prompt: string }
        expect(leased.prompt).toContain("Lyra sobe a escada do farol.")

        await MaddoxHarnessTaskModel.updateOne({ taskId: leased.taskId }, { $set: { leaseUntil: new Date(Date.now() - 1_000) } })
        const again = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        expect(again.taskId).toBeTruthy()
        expect(again.taskId).not.toBe(leased.taskId)
        expect((await out("submit_narration", { campaignId: id, taskId: leased.taskId, content: "x" })).error).toMatchObject({ code: "TASK_EXPIRED" })

        await out("submit_narration", { campaignId: id, taskId: again.taskId, content: "No alto, uma lanterna apagada." })
        await waitForCampaignIdle(id)
        expect((await narrations(id)).map((item) => item.turnNumber)).toEqual([1, 2])
    })

    it("10 minutos sem sinal do terminal: a campanha volta ao Maddox do servidor, que narra no mesmo job", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        const task = await openTask(id)
        const past = new Date(Date.now() - 11 * 60 * 1000)
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "masterSeat.lastSeenAt": past } })
        await MaddoxHarnessTaskModel.collection.updateOne({ _id: task._id }, { $set: { createdAt: past } })
        script.push("O Maddox do servidor narra a abertura.")

        const result = await recoverHarnessTasks()
        expect(result.reverted).toBe(1)
        await waitForCampaignIdle(id)

        const campaign = await MaddoxCampaignModel.findById(id).lean()
        expect(campaign?.masterEngine).toBe("server")
        expect(campaign?.masterSeat?.revertedAt).toBeTruthy()
        expect((await narrations(id)).map((item) => item.content)).toEqual([expect.stringContaining("Maddox do servidor")])
        expect((await MaddoxHarnessTaskModel.findById(task._id).lean())?.status).toBe("reverted")

        const state = await game.getGameState(id, owner)
        expect(state.master).toMatchObject({ engine: "server", revertedAt: expect.any(String) })
    })

    it("tarefa órfã (sem job vivo, reinício) expira na recuperação; rodar de novo não muda nada", async () => {
        const id = await harnessTable()
        await MaddoxHarnessTaskModel.create({ campaignId: id, assigneeUserId: owner, kind: "narration", jobId: "job-perdido", turnNumber: 1, status: "pending" })
        expect(await recoverHarnessTasks()).toMatchObject({ expired: 1 })
        expect(await recoverHarnessTasks()).toMatchObject({ expired: 0, reverted: 0 })
        expect((await MaddoxHarnessTaskModel.findOne({ campaignId: id }).lean())?.status).toBe("expired")
    })

    it("o estado da mesa mostra o mestre no terminal e a tarefa aguardada", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const state = await game.getGameState(id, owner)
        expect(state.master).toMatchObject({ engine: "harness", ownerName: "DONO", awaitingSince: expect.any(String), task: "narration" })
    })

    it("as tarefas encerradas têm índice TTL em finishedAt", async () => {
        const indexes = await MaddoxHarnessTaskModel.collection.indexes()
        expect(indexes.find((index) => index.key.finishedAt === 1)?.expireAfterSeconds).toBe(7 * 24 * 60 * 60)
    })
})

describe("costura maddoxGenerate", () => {
    it("servidor fora do segundo plano ou dentro de uma chamada do terminal; tarefa em segundo plano numa campanha harness", async () => {
        const id = await harnessTable()
        const { maddoxGenerate } = await import("@/features/maddox/server/harness-generate")
        const { runInBackground, runInMcpCall } = await import("@/features/maddox/server/run-context")
        const { jsonResultProblem } = await import("@/features/maddox/server/harness-generate")
        const spec = { campaignId: id, kind: "milestone" as const, title: "Marco", instructions: "Avalie", prompt: "Texto", output: "json" as const, validate: (text: string) => jsonResultProblem(text, JSON.parse) }
        const server = vi.fn(async () => '{"origem":"servidor"}')

        expect(await maddoxGenerate(spec, server)).toContain("servidor")
        expect(await runInMcpCall(owner, () => runInBackground({ jobId: null, campaignId: id }, () => runInMcpCall(owner, () => maddoxGenerate(spec, server))))).toContain("servidor")
        expect(server).toHaveBeenCalledTimes(2)

        const pending = runInBackground({ jobId: null, campaignId: id }, () => maddoxGenerate(spec, server))
        await openTask(id)
        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string; kind: string; submitWith: string }
        expect(task).toMatchObject({ kind: "milestone", submitWith: "submit_task_result" })
        expect((await out("submit_task_result", { campaignId: id, taskId: task.taskId, content: "não é json" })).error).toMatchObject({ code: "INVALID_RESULT" })
        expect((await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "texto" })).error).toMatchObject({ code: "WRONG_TASK_KIND" })
        await out("submit_task_result", { campaignId: id, taskId: task.taskId, content: '{"origem":"terminal"}' })
        expect(await pending).toContain("terminal")
        expect(server).toHaveBeenCalledTimes(2)
    })
})
