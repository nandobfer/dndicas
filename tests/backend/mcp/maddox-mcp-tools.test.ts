import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import { rpcCall, seedUser, toolOutput } from "./maddox-mcp-helpers"

/**
 * DND-28 — ferramentas do jogador pelo terminal: entrevista pelo Maddox do servidor (resultado inteiro, sem NDJSON),
 * memórias globais do Maddox sem distinção de dono, Personagem Opex com a permissão própria e a espera de `get_game`.
 */

const auth = vi.hoisted(() => ({ users: new Map<string, { userId: string; permissions: string[] }>() }))
const memories = vi.hoisted(() => ({ items: [] as { id: string; title: string; text: string; updatedAt: string | null; by: string }[], channel: "" }))
const interview = vi.hoisted(() => ({ lines: [] as Record<string, unknown>[], busy: false }))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => undefined) }))
vi.mock("@/features/maddox/server/settings", async () => {
    const { DEFAULT_MADDOX_SETTINGS } = await import("@/features/maddox/schemas")
    return { loadMaddoxSettings: vi.fn(async () => ({ settings: { ...DEFAULT_MADDOX_SETTINGS, enabled: true }, isDefault: false, updatedAt: null })), maddoxAvailability: vi.fn(async () => ({ available: true, reason: null })) }
})
vi.mock("@/features/engramind/server/campaign-channels", () => ({ provisionCampaignMemoryNetworkSafely: vi.fn(async () => undefined) }))
vi.mock("@/features/engramind/server/campaign-memories", async () => (await import("../../helpers/campaign-memories-mock")).campaignMemoriesModule)
vi.mock("@/features/engramind/server/global-memories", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/features/engramind/server/global-memories")>()
    return {
        ...original,
        globalMemoriesFor: (_identity: string, channel: string) => {
            memories.channel = channel
            return {
                list: async () => memories.items.map(({ by, ...item }) => (void by, item)),
                create: async (input: { title: string; text: string }, actorId: string) => {
                    const item = { id: `m${memories.items.length + 1}`, ...input, updatedAt: null, by: actorId }
                    memories.items.push(item)
                    return item
                },
                update: async (id: string, input: { title: string; text: string }, actorId: string) => {
                    const item = memories.items.find((entry) => entry.id === id)!
                    Object.assign(item, input, { by: actorId })
                    return item
                },
                remove: async () => undefined,
            }
        },
    }
})
vi.mock("@/features/maddox/server/interviews", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/features/maddox/server/interviews")>()
    const { DomainError } = await import("@/lib/api/route")
    return {
        ...original,
        startInterview: vi.fn(async () => ({ interview: { status: "in-progress" }, turn: { fake: true } })),
        sendInterviewMessage: vi.fn(async () => {
            if (interview.busy) throw new DomainError(409, "O Maddox ainda está respondendo. Aguarde.", "INTERVIEW_BUSY")
            return { fake: true }
        }),
        runTurn: vi.fn(async (_turn: unknown, emit: (line: Record<string, unknown>) => void) => {
            for (const line of interview.lines) emit(line)
        }),
    }
})
const tactical = vi.hoisted(() => ({ calls: [] as { fn: string; args: unknown[] }[] }))
const fakeState = vi.hoisted(() => (campaignId: string) => ({ campaignId, name: "Brumas", rigor: "fiel-dnd", status: "active", master: undefined, turn: { number: 3, phase: "players", pendingChecks: [], pendingCombat: [], combatActor: null }, me: { memberId: "m1", isOwner: true, ready: true, eligible: true, declared: false }, participants: [], npcs: [], combat: null, messages: [], hasMore: false }))
vi.mock("@/features/maddox/server/tactical-actions", () => ({
    submitCombatAction: vi.fn(async (...args: unknown[]) => (tactical.calls.push({ fn: "submitCombatAction", args }), fakeState(String(args[0])))),
    rollCombatAction: vi.fn(async (...args: unknown[]) => (tactical.calls.push({ fn: "rollCombatAction", args }), { roll: { total: 17 }, state: fakeState(String(args[0])) })),
    endCombatTurn: vi.fn(async (...args: unknown[]) => (tactical.calls.push({ fn: "endCombatTurn", args }), fakeState(String(args[0])))),
}))
const swap = vi.hoisted(() => ({ source: "harness" as "harness" | "server" }))
vi.mock("@/features/maddox/server/level-up-ai", () => ({
    askSpellSwap: vi.fn(async (input: { onSource?: (source: "server" | "harness") => void }) => {
        input.onSource?.(swap.source)
        return { permite: false }
    }),
}))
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
const { MaddoxCampaignMemberModel, MaddoxCampaignModel, MaddoxCharacterModel } = await import("@/features/maddox/models")
const campaigns = await import("@/features/maddox/server/campaigns")

let mongo: MongoMemoryServer
const OWNER = "dndicas_mcp_dono000000000000000000000000000000001"
const OTHER = "dndicas_mcp_outra00000000000000000000000000000002"
let owner: string
let other: string

const out = async (token: string, name: string, args: Record<string, unknown> = {}) => toolOutput((await rpcCall(route.POST, token, "tools/call", { name, arguments: args })).body)

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_mcp_tools_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
})

beforeEach(async () => {
    campaignMemoriesStore.reset()
    memories.items.length = 0
    interview.lines = []
    interview.busy = false
    await Promise.all([mongoose.connection.collection("users").deleteMany({}), MaddoxCampaignModel.deleteMany({}), MaddoxCampaignMemberModel.deleteMany({}), MaddoxCharacterModel.deleteMany({})])
    owner = await seedUser("dono")
    other = await seedUser("outra")
    auth.users.clear()
    auth.users.set(OWNER, { userId: owner, permissions: ["maddox.play"] })
    auth.users.set(OTHER, { userId: other, permissions: ["maddox.play"] })
})

describe("entrevista pelo terminal (Maddox do servidor)", () => {
    it("devolve a fala final de uma vez, sem NDJSON; erro do servidor volta com o código", async () => {
        const created = await campaigns.createCampaign({ name: "Brumas", rigor: "narrativo" }, owner, { engine: "harness" })
        interview.lines = [{ type: "start" }, { type: "delta", text: "Ol" }, { type: "done", message: { role: "maddox", content: "Olá! Que mundo você imagina?" }, interview: { status: "in-progress" } }]
        const started = await out(OWNER, "start_interview", { campaignId: created.id, kind: "scenario" })
        expect(started).toMatchObject({ message: { content: "Olá! Que mundo você imagina?" }, error: null })

        interview.lines = [{ type: "error", message: "O Maddox não respondeu. Tente de novo." }]
        expect(await out(OWNER, "send_interview_message", { campaignId: created.id, kind: "scenario", content: "Um porto." })).toMatchObject({ message: null, error: "O Maddox não respondeu. Tente de novo." })

        interview.busy = true
        expect((await out(OWNER, "send_interview_message", { campaignId: created.id, kind: "scenario", content: "Um porto." })).error).toMatchObject({ code: "INTERVIEW_BUSY" })
    })
})

describe("memórias globais do Maddox", () => {
    it("qualquer usuário autenticado lê e grava no canal dndicas/maddox; a busca ignora acentos", async () => {
        await out(OWNER, "save_maddox_memory", { title: "Ritmo", text: "Muita ação de cenas curtas." })
        await out(OTHER, "save_maddox_memory", { title: "Tom", text: "Narração sombria e poética." })
        expect(memories.channel).toBe("dndicas/maddox")
        expect(memories.items.map((item) => item.by)).toEqual([owner, other])
        const found = (await out(OTHER, "search_maddox_memories", { q: "ACAO DE CENAS" })) as { items: { title: string }[] }
        expect(found.items.map((item) => item.title)).toEqual(["Ritmo"])
        await out(OTHER, "update_maddox_memory", { memoryId: "m1", title: "Ritmo", text: "Cenas curtas." })
        expect((await out(OWNER, "list_maddox_memories")) as { items: unknown[] }).toMatchObject({ items: [{ text: "Cenas curtas." }, { title: "Tom" }] })
    })
})

describe("Personagem Opex pelo terminal", () => {
    it("exige a permissão maddox.opex", async () => {
        const created = await campaigns.createCampaign({ name: "Brumas", rigor: "narrativo" }, owner, { engine: "harness" })
        expect((await out(OWNER, "add_opex_character", { campaignId: created.id, interviewMode: "autonomous" })).error).toMatchObject({ code: "FORBIDDEN" })
    })
})

describe("combate tático pelo terminal (contrato dos argumentos)", () => {
    it("combat_action, roll_combat_action e end_combat_turn repassam os argumentos validados ao motor do servidor", async () => {
        const created = await campaigns.createCampaign({ name: "Brumas", rigor: "fiel-dnd" }, owner, { engine: "harness" })
        tactical.calls.length = 0
        const action = await out(OWNER, "combat_action", { campaignId: created.id, economy: "action", optionId: "attack:arco-longo", targets: ["goblin-1"] })
        expect(action.error).toBeUndefined()
        expect((await out(OWNER, "roll_combat_action", { campaignId: created.id, actionId: "a1" })) as { roll: { total: number } }).toMatchObject({ roll: { total: 17 } })
        await out(OWNER, "end_combat_turn", { campaignId: created.id, movimento: "recua 6 m" })
        expect(tactical.calls).toEqual([
            { fn: "submitCombatAction", args: [created.id, { economy: "action", optionId: "attack:arco-longo", targets: ["goblin-1"] }, owner] },
            { fn: "rollCombatAction", args: [created.id, "a1", owner] },
            { fn: "endCombatTurn", args: [created.id, { movimento: "recua 6 m" }, owner] },
        ])
        // Economia inválida: recusada na validação, sem chegar ao motor.
        const invalid = await rpcCall(route.POST, OWNER, "tools/call", { name: "combat_action", arguments: { campaignId: created.id, economy: "reaction", optionId: "x" } })
        expect(invalid.body.result?.isError ?? Boolean(invalid.body.error)).toBe(true)
        expect(tactical.calls).toHaveLength(3)
    })
})

describe("troca de magia decidida pelo terminal", () => {
    it("o julgamento do terminal não entra no cache global da classe; o do servidor entra", async () => {
        const { spellSwapResolver } = await import("@/features/maddox/server/spell-swap")
        const { MaddoxSpellSwapRuleModel } = await import("@/features/maddox/models/maddox-spell-swap-rule")
        await MaddoxSpellSwapRuleModel.deleteMany({})
        const input = { classId: "bardo", subclassId: null, className: "Bardo", traits: [{ id: "t1", label: "Conjuração", text: "Ao ganhar um nível, você pode substituir uma magia." }] }
        swap.source = "harness"
        await spellSwapResolver("fiel-dnd", owner, { _id: "c1", name: "Mesa", rigor: "fiel-dnd" })(input as never)
        expect(await MaddoxSpellSwapRuleModel.countDocuments({})).toBe(0)
        swap.source = "server"
        await spellSwapResolver("fiel-dnd", owner, null)(input as never)
        expect(await MaddoxSpellSwapRuleModel.countDocuments({})).toBe(1)
    })
})

describe("espera sem perder a publicação", () => {
    it("inscrição antes da leitura: a mudança publicada logo depois acorda a espera", async () => {
        const { subscribeCampaignChange, notifyCampaignWaiters } = await import("@/features/maddox/server/game-waiters")
        const change = subscribeCampaignChange("c-espera", 5)
        notifyCampaignWaiters("c-espera")
        expect(await change.promise).toBe(true)
        const idle = subscribeCampaignChange("c-espera", 5)
        idle.cancel()
        expect(await idle.promise).toBe(false)
    })
})

describe("get_game com espera", () => {
    it("sem nada a fazer, espera a próxima mudança da campanha e responde", async () => {
        const created = await campaigns.createCampaign({ name: "Brumas", rigor: "narrativo" }, owner, { engine: "harness" })
        const { notifyCampaignWaiters } = await import("@/features/maddox/server/game-waiters")
        const started = Date.now()
        // Repete o aviso: numa máquina lenta, um único poderia sair antes de a espera começar.
        const notify = setInterval(() => notifyCampaignWaiters(created.id), 50)
        const state = await out(OWNER, "get_game", { campaignId: created.id, waitSeconds: 20 }).finally(() => clearInterval(notify))
        expect(Date.now() - started).toBeLessThan(15_000)
        expect(state).toMatchObject({ campaignId: created.id, status: "lobby", master: { engine: "harness" } })
    })
})
