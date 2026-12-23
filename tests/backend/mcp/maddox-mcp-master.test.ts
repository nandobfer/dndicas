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
// O motor de dados conecta pelo `dbConnect` do core: no teste, a conexão já é a do MongoDB em memória.
vi.mock("@/core/database/db", () => ({ default: vi.fn(async () => undefined) }))
// Tetos encurtados: a dica dos testes (JEV desligado) e a geração do servidor depois da reversão (stream que trava).
vi.mock("@/features/maddox/constants", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/features/maddox/constants")>()), MADDOX_CHECK_HINT_TIMEOUT_MS: 80, MADDOX_MASTER_GENERATION_TIMEOUT_MS: 1_500, MADDOX_MASTER_RETRY_MS: 1 }))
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
                // Provedor que trava e ignora o abort: só a rejeição independente do teto libera a fila.
                if (text === "__hang__") await new Promise<never>(() => undefined)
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
const { CharacterSheet } = await import("@/features/character-sheets/models/character-sheet")
const campaigns = await import("@/features/maddox/server/campaigns")
const game = await import("@/features/maddox/server/game")
const { waitForCampaignIdle } = await import("@/features/maddox/server/game-live")
const { leaseNextHarnessTask, resetHarnessWaiters, runHarnessTask, submitHarnessTask } = await import("@/features/maddox/server/harness-tasks")
const { recoverHarnessTasks } = await import("@/features/maddox/server/harness-recovery")
const { resetMcpPresence } = await import("@/features/maddox/server/mcp-presence")

let mongo: MongoMemoryServer
let owner: string
const TOKEN = "dndicas_mcp_mestre00000000000000000000000000001234"

const call = (name: string, args: Record<string, unknown> = {}) => rpcCall(route.POST, TOKEN, "tools/call", { name, arguments: args })
const out = async (name: string, args: Record<string, unknown> = {}) => toolOutput((await call(name, args)).body)

async function harnessTable(rigor: "narrativo" | "equilibrado" = "narrativo"): Promise<string> {
    const created = await campaigns.createCampaign({ name: "Brumas do Norte", rigor }, owner, { engine: "harness" })
    await MaddoxCampaignModel.updateOne({ _id: created.id }, { $set: { "scenarioInterview.status": "done", setting: "## Universo\nUm porto envolto em névoa.", openingSituation: "O farol do porto se apagou." } })
    const member = await MaddoxCampaignMemberModel.findOne({ campaignId: created.id, userId: owner }).lean()
    const sheet = rigor === "narrativo" ? null : await CharacterSheet.create({ slug: `lyra-${owner}`, userId: owner, username: "Lyra", name: "Lyra", level: 1, dexterity: 16 })
    const character = await MaddoxCharacterModel.create({ campaignId: created.id, memberId: member!._id, userId: owner, name: "Lyra", profile: { capacidades: "Arqueira." }, sheetId: sheet?._id ?? null, interview: { status: "done", scriptVersion: 0 } })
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
})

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
        CharacterSheet.deleteMany({}),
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
        // Mutação do mestre pelo terminal na trilha CampanhaMaddox (a origem MCP entra pelo recordAudit).
        const { recordAudit } = await import("@/lib/db")
        expect(vi.mocked(recordAudit).mock.calls.map(([entry]) => entry)).toContainEqual(expect.objectContaining({ entidade: "CampanhaMaddox", entidadeId: id, depois: expect.objectContaining({ mestre: "terminal", acao: "save_npc", tarefa: expect.any(String) }) }))

        const sent = await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "A névoa cobre o cais. **Bartolomeu** acena. O que vocês fazem?" })
        expect(sent).toMatchObject({ ok: true, kind: "narration" })
        expect(vi.mocked(recordAudit).mock.calls.map(([entry]) => entry)).toContainEqual(expect.objectContaining({ depois: expect.objectContaining({ acao: "envio (narration)" }) }))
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

    it("teste pelo terminal: o mestre pede request_check, o jogador rola com roll_check e a continuação vira tarefa", async () => {
        const id = await harnessTable("equilibrado")
        await game.startCampaign(id, owner)
        await openTask(id)
        const opening = (await out("get_master_task", { campaignId: id })) as { taskId: string; tools: string[] }
        expect(opening.tools).toContain("request_check")
        const requested = await out("request_check", { campaignId: id, taskId: opening.taskId, personagem: "Lyra", tipo: "pericia", pericia: "Furtividade", cd: 12, motivo: "Esgueirar-se pelo cais" })
        expect(requested.error).toBeUndefined()
        await out("submit_narration", { campaignId: id, taskId: opening.taskId, content: "Lyra tenta passar pelos guardas sem ser vista." })
        await waitForCampaignIdle(id)

        const pending = (await out("list_pending_checks", { campaignId: id })) as { checks: { checkId: string }[] }
        expect(pending.checks).toHaveLength(1)
        const rolled = (await out("roll_check", { campaignId: id, checkId: pending.checks[0]!.checkId })) as { roll: { total: number } }
        expect(typeof rolled.roll.total).toBe("number")

        await openTask(id)
        const continuation = (await out("get_master_task", { campaignId: id })) as { taskId: string; kind: string }
        expect(continuation.kind).toBe("continuation")
        await out("submit_narration", { campaignId: id, taskId: continuation.taskId, content: "Os guardas não notam Lyra. O que você faz?" })
        await waitForCampaignIdle(id)
        expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.phase).toBe("players")
    })

    it("a primeira chamada depois do prazo reverte antes de renovar o sinal; o envio antigo recebe TASK_EXPIRED", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        const past = new Date(Date.now() - 11 * 60 * 1000)
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "masterSeat.lastSeenAt": past } })
        await MaddoxHarnessTaskModel.collection.updateOne({ taskId: task.taskId }, { $set: { createdAt: past } })
        script.push("O servidor narra.")

        await out("get_game", { campaignId: id })
        await waitForCampaignIdle(id)
        expect((await MaddoxCampaignModel.findById(id).lean())?.masterEngine).toBe("server")
        expect((await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "Tarde demais." })).error).toMatchObject({ code: "TASK_EXPIRED" })
        expect((await out("get_master_task", { campaignId: id })).error).toMatchObject({ code: "MASTER_ENGINE_SERVER" })
    })

    it("a reversão é condicional ao sinal observado: um sinal novo mantém a tarefa no terminal", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const { revertToServer } = await import("@/features/maddox/server/harness-tasks")
        expect(await revertToServer(id, "idle", new Date(0))).toBe(false)
        expect((await MaddoxCampaignModel.findById(id).lean())?.masterEngine).toBe("harness")
        expect(await MaddoxHarnessTaskModel.countDocuments({ campaignId: id, status: "pending" })).toBe(1)
    })

    it("depois da reversão, um provedor que trava e ignora o abort não segura a fila: o teto do servidor encerra o job", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        const task = await openTask(id)
        const past = new Date(Date.now() - 11 * 60 * 1000)
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "masterSeat.lastSeenAt": past } })
        await MaddoxHarnessTaskModel.collection.updateOne({ _id: task._id }, { $set: { createdAt: past } })
        script.push("__hang__")
        await recoverHarnessTasks()
        const started = Date.now()
        await waitForCampaignIdle(id)
        expect(Date.now() - started).toBeLessThan(15_000)
        expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.failedAt).toBeTruthy()
    })

    it("a rotina de recuperação não reverte se o terminal gravou um sinal novo entre a leitura e a reversão", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        const task = await openTask(id)
        const past = new Date(Date.now() - 11 * 60 * 1000)
        await MaddoxHarnessTaskModel.collection.updateOne({ _id: task._id }, { $set: { createdAt: past } })
        // A rotina lê o sinal antigo…
        const stale = { ...(await MaddoxCampaignModel.findById(id).select("ownerId masterEngine masterSeat").lean())!, masterSeat: { userId: owner, lastSeenAt: past } }
        const find = vi.spyOn(MaddoxCampaignModel, "find").mockImplementationOnce((() => ({ select: () => ({ lean: async () => [stale] }) })) as never)
        // …mas o terminal acabou de gravar um sinal novo (o do banco é o de agora).
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "masterSeat.lastSeenAt": new Date() } })
        expect(await recoverHarnessTasks()).toMatchObject({ reverted: 0 })
        find.mockRestore()
        expect((await MaddoxCampaignModel.findById(id).lean())?.masterEngine).toBe("harness")
        expect(await MaddoxHarnessTaskModel.countDocuments({ campaignId: id, status: "pending" })).toBe(1)
    })

    it("com o lease válido e o Maddox desabilitado, o envio e a releitura devolvem MADDOX_UNAVAILABLE e a tarefa segue aberta", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        const { maddoxAvailability } = await import("@/features/maddox/server/settings")
        vi.mocked(maddoxAvailability).mockResolvedValueOnce({ available: false, reason: "O Agente Maddox está desligado." })
        expect((await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "Texto." })).error).toMatchObject({ code: "MADDOX_UNAVAILABLE" })
        vi.mocked(maddoxAvailability).mockResolvedValueOnce({ available: false, reason: "O Agente Maddox está desligado." })
        expect((await out("get_master_task", { campaignId: id, taskId: task.taskId })).error).toMatchObject({ code: "MADDOX_UNAVAILABLE" })
        expect((await MaddoxHarnessTaskModel.findOne({ taskId: task.taskId }).lean())?.status).toBe("leased")
        // Lease inválido continua TASK_EXPIRED (o lease decide antes da disponibilidade).
        expect((await out("submit_narration", { campaignId: id, taskId: "00000000-0000-0000-0000-000000000000", content: "x" })).error).toMatchObject({ code: "TASK_EXPIRED" })
        await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "A névoa sobe." })
        await waitForCampaignIdle(id)
    })

    it("narração aceita cuja gravação falhou é reaproveitada na retomada: aparece uma única vez, sem novo envio", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        // O mestre grava a cena na própria tarefa: na retomada, as instruções são recompostas com ela (outro texto).
        expect((await out("update_campaign_state", { campaignId: id, taskId: task.taskId, scene: "Farol aceso", location: "Cais", situation: "Luz no farol" })).error).toBeUndefined()
        const insert = vi.spyOn(MaddoxCampaignMessageModel, "insertMany").mockRejectedValueOnce(new Error("banco fora do ar"))
        expect(await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "O farol pisca uma vez." })).toMatchObject({ ok: true })
        await waitForCampaignIdle(id)
        insert.mockRestore()
        expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.failedAt).toBeTruthy()
        expect((await MaddoxHarnessTaskModel.findOne({ campaignId: id }).lean())?.status).toBe("accepted")

        // Retomada pela leitura da mesa: o mesmo resultado volta, sem tarefa nova para o terminal.
        await new Promise((resolve) => setTimeout(resolve, 5))
        await game.getGameState(id, owner)
        await waitForCampaignIdle(id)
        expect((await narrations(id)).map((item) => item.content)).toEqual([expect.stringContaining("O farol pisca uma vez.")])
        expect(await MaddoxHarnessTaskModel.countDocuments({ campaignId: id })).toBe(1)
        expect((await MaddoxHarnessTaskModel.findOne({ campaignId: id }).lean())?.status).toBe("done")
        expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.phase).toBe("players")
    })

    it("retomada de narração aceita com teste pedido: o card volta uma única vez e a mesa aguarda a rolagem", async () => {
        const id = await harnessTable("equilibrado")
        await game.startCampaign(id, owner)
        await openTask(id)
        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        expect((await out("update_campaign_state", { campaignId: id, taskId: task.taskId, scene: "Cais vigiado", location: "Cais", situation: "Guardas na ronda" })).error).toBeUndefined()
        expect((await out("request_check", { campaignId: id, taskId: task.taskId, personagem: "Lyra", tipo: "pericia", pericia: "Furtividade", cd: 12, motivo: "Passar pelos guardas" })).error).toBeUndefined()
        const insert = vi.spyOn(MaddoxCampaignMessageModel, "insertMany").mockRejectedValueOnce(new Error("banco fora do ar"))
        await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "Lyra se esgueira rente ao muro." })
        await waitForCampaignIdle(id)
        insert.mockRestore()
        expect(await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "check" })).toBe(0)

        await new Promise((resolve) => setTimeout(resolve, 5))
        await game.getGameState(id, owner)
        await waitForCampaignIdle(id)
        expect((await narrations(id)).map((item) => item.content)).toEqual([expect.stringContaining("esgueira rente ao muro")])
        const checks = await MaddoxCampaignMessageModel.find({ campaignId: id, kind: "check" }).lean<{ check: { status: string; skill: string } }[]>()
        expect(checks).toHaveLength(1)
        expect(checks[0]!.check).toMatchObject({ status: "pending", skill: "Furtividade" })
        const campaign = (await MaddoxCampaignModel.findById(id).lean())!
        expect(campaign.turn).toMatchObject({ phase: "master", awaitingChecks: true })
        expect(await MaddoxHarnessTaskModel.countDocuments({ campaignId: id })).toBe(1)
        expect(((await out("list_pending_checks", { campaignId: id })) as { checks: unknown[] }).checks).toHaveLength(1)
    })

    it("resultado aceito e não gravado (job perdido) é reaproveitado na retomada, sem nova tarefa", async () => {
        const id = await harnessTable()
        const { runHarnessTask } = await import("@/features/maddox/server/harness-tasks")
        await MaddoxHarnessTaskModel.create({ campaignId: id, assigneeUserId: owner, kind: "narration", jobId: "job-perdido", turnNumber: 1, instructions: "I", prompt: "P", status: "accepted", result: "Narração já aceita." })
        const text = await runHarnessTask(id, { kind: "narration", title: "t", instructions: "I", prompt: "P", output: "markdown", jobId: null, turnNumber: 1 })
        expect(text).toBe("Narração já aceita.")
        expect(await MaddoxHarnessTaskModel.countDocuments({ campaignId: id })).toBe(1)
        expect((await MaddoxHarnessTaskModel.findOne({ campaignId: id }).lean())?.status).toBe("done")
    })

    it("envio de narração de um job fica accepted até o job gravar e então vira done", async () => {
        const id = await harnessTable()
        await game.startCampaign(id, owner)
        await openTask(id)
        const task = (await out("get_master_task", { campaignId: id })) as { taskId: string }
        await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "A névoa se abre." })
        await waitForCampaignIdle(id)
        const doc = await MaddoxHarnessTaskModel.findOne({ campaignId: id }).lean()
        expect(doc).toMatchObject({ status: "done", result: "A névoa se abre." })
    })

    it("terminal que consulta assim que a tarefa é gravada a recebe, em vez de expirá-la como órfã", async () => {
        const id = await harnessTable()
        const create = MaddoxHarnessTaskModel.create.bind(MaddoxHarnessTaskModel) as (doc: unknown) => Promise<unknown>
        let leased: Awaited<ReturnType<typeof leaseNextHarnessTask>> = null
        // A consulta cai exatamente entre a gravação no banco e o retorno dela ao job.
        const spy = vi.spyOn(MaddoxHarnessTaskModel, "create").mockImplementationOnce((async (doc: unknown) => {
            const saved = await create(doc)
            leased = await leaseNextHarnessTask(id)
            return saved
        }) as never)
        const running = runHarnessTask(id, { kind: "narration", jobId: null, turnNumber: 1, title: "Abertura", instructions: "Narre.", prompt: "Comece.", output: "markdown" } as Parameters<typeof runHarnessTask>[1])
        await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
        await spy.mock.results[0]!.value
        spy.mockRestore()
        expect(leased).not.toBeNull()
        await submitHarnessTask(id, leased!["taskId"] as string, "O farol se acende.", "narration")
        expect(await running).toBe("O farol se acende.")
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
