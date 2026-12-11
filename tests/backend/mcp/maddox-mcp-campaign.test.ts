import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import { rpcCall, seedUser, toolOutput } from "./maddox-mcp-helpers"

/**
 * DND-28 — MCP das campanhas (`/api/mcp/maddox`): autenticação pelo token pessoal, guarda singleplayer, criação da
 * campanha com o mestre no terminal, convite recusado na web, auditoria `via: "mcp"` e presença pelo terminal.
 */

const audits = vi.hoisted(() => [] as Record<string, unknown>[])
const auth = vi.hoisted(() => ({ users: new Map<string, { userId: string; permissions: string[] }>() }))

vi.mock("@/lib/db", async () => {
    const { currentAuditOrigin } = await import("@/lib/db/audit-origin")
    return {
        dbConnect: vi.fn(async () => undefined),
        recordAudit: vi.fn(async (input: Record<string, unknown>) => {
            const origin = currentAuditOrigin()
            audits.push({ ...input, origin })
        }),
        AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" },
    }
})
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => undefined) }))
vi.mock("@/features/maddox/server/settings", async () => {
    const { DEFAULT_MADDOX_SETTINGS } = await import("@/features/maddox/schemas")
    return { loadMaddoxSettings: vi.fn(async () => ({ settings: { ...DEFAULT_MADDOX_SETTINGS, enabled: true }, isDefault: false, updatedAt: null })), maddoxAvailability: vi.fn(async () => ({ available: true, reason: null })) }
})
vi.mock("@/features/engramind/server/campaign-channels", () => ({ provisionCampaignMemoryNetworkSafely: vi.fn(async () => undefined) }))
vi.mock("@/features/engramind/server/campaign-memories", async () => (await import("../../helpers/campaign-memories-mock")).campaignMemoriesModule)
vi.mock("@/features/mcp/server/mcp-auth-service", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/features/mcp/server/mcp-auth-service")>()
    return {
        ...original,
        resolveMcpAuthContext: vi.fn(async (headers: Headers) => {
            const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null
            if (!token) return null
            const found = auth.users.get(token)
            if (!found) throw new original.McpAuthError("Token inválido", "MCP_TOKEN_INVALID")
            return { userId: found.userId, username: null, name: null, email: null, role: "user", permissions: found.permissions }
        }),
    }
})

const { campaignMemoriesStore } = await import("../../helpers/campaign-memories-mock")
const route = await import("@/app/api/mcp/maddox/route")
const { MaddoxCampaignMemberModel, MaddoxCampaignModel, MaddoxCharacterModel } = await import("@/features/maddox/models")
const campaigns = await import("@/features/maddox/server/campaigns")
const { isMcpPresent, resetMcpPresence } = await import("@/features/maddox/server/mcp-presence")

let mongo: MongoMemoryServer
let owner: string
let other: string

const OWNER_TOKEN = "dndicas_mcp_dono0000000000000000000000000000abcd"
const OTHER_TOKEN = "dndicas_mcp_outro000000000000000000000000000wxyz"
const NO_PLAY_TOKEN = "dndicas_mcp_semjogo00000000000000000000000000000"

const call = (token: string | null, name: string, args: Record<string, unknown> = {}) => rpcCall(route.POST, token, "tools/call", { name, arguments: args })

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_mcp_campaign_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
}, 30_000)

beforeEach(async () => {
    campaignMemoriesStore.reset()
    resetMcpPresence()
    audits.length = 0
    await Promise.all([mongoose.connection.collection("users").deleteMany({}), MaddoxCampaignModel.deleteMany({}), MaddoxCampaignMemberModel.deleteMany({}), MaddoxCharacterModel.deleteMany({})])
    owner = await seedUser("dono")
    other = await seedUser("outro")
    auth.users.clear()
    auth.users.set(OWNER_TOKEN, { userId: owner, permissions: ["maddox.play"] })
    auth.users.set(OTHER_TOKEN, { userId: other, permissions: ["maddox.play"] })
    auth.users.set(NO_PLAY_TOKEN, { userId: other, permissions: ["catalog.view"] })
})

describe("autenticação do MCP das campanhas", () => {
    it("401 sem token e com token inválido; 403 sem maddox.play — antes do transporte, em pt-BR", async () => {
        const missing = await call(null, "get_started")
        expect(missing.status).toBe(401)
        expect(missing.body.error?.data?.code).toBe("MCP_TOKEN_REQUIRED")
        expect(missing.body.error?.message).toContain("/profile")

        const invalid = await call("dndicas_mcp_qualquer", "get_started")
        expect(invalid.status).toBe(401)
        expect(invalid.body.error?.message).toContain("inválido")

        const forbidden = await call(NO_PLAY_TOKEN, "get_started")
        expect(forbidden.status).toBe(403)
        expect(forbidden.body.error?.message).toContain("maddox.play")
    })

    it("lista as ferramentas; as do mestre exigem campaignId e taskId", async () => {
        const { body } = await rpcCall(route.POST, OWNER_TOKEN, "tools/list")
        const tools = body.result!.tools!
        const names = tools.map((tool) => tool.name)
        expect(names).toEqual(expect.arrayContaining(["get_started", "create_campaign", "take_master_seat", "start_interview", "declare_action", "get_master_task", "submit_narration", "save_npc", "request_check", "save_maddox_memory"]))
        for (const name of ["save_npc", "request_check", "update_campaign_state"]) expect(tools.find((tool) => tool.name === name)!.inputSchema.required).toEqual(expect.arrayContaining(["campaignId", "taskId"]))
        expect(names).not.toContain("set_character_draft")
    })
})

describe("guarda singleplayer", () => {
    it("404 para não membro, 403 MCP_OWNER_ONLY para jogador, 409 HARNESS_SINGLEPLAYER com outro humano", async () => {
        const created = await campaigns.createCampaign({ name: "Mesa web", rigor: "narrativo" }, owner)
        const outsider = await call(OTHER_TOKEN, "get_campaign", { campaignId: created.id })
        expect(toolOutput(outsider.body).error).toMatchObject({ code: "NOT_FOUND" })

        const { token } = await campaigns.getInviteLink(created.id, owner)
        await campaigns.joinByInvite(token, other)
        const player = await call(OTHER_TOKEN, "get_campaign", { campaignId: created.id })
        expect(toolOutput(player.body).error).toMatchObject({ code: "MCP_OWNER_ONLY" })

        const crowded = await call(OWNER_TOKEN, "get_campaign", { campaignId: created.id })
        expect(toolOutput(crowded.body).error).toMatchObject({ code: "HARNESS_SINGLEPLAYER" })
        // A lista só mostra as campanhas singleplayer.
        const list = toolOutput((await call(OWNER_TOKEN, "list_campaigns")).body) as { items: unknown[] }
        expect(list.items).toHaveLength(0)
    })

    it("take_master_seat é recusado com outro humano; em campanha só do dono vira terminal (auditado)", async () => {
        const created = await campaigns.createCampaign({ name: "Mesa web", rigor: "narrativo" }, owner)
        const taken = toolOutput((await call(OWNER_TOKEN, "take_master_seat", { campaignId: created.id })).body)
        expect(taken).toMatchObject({ masterEngine: "harness", changed: true })
        expect(audits.some((entry) => (entry.depois as Record<string, unknown>)?.masterEngine === "harness")).toBe(true)

        const second = await campaigns.createCampaign({ name: "Mesa cheia", rigor: "narrativo" }, owner)
        await campaigns.joinByInvite((await campaigns.getInviteLink(second.id, owner)).token, other)
        expect(toolOutput((await call(OWNER_TOKEN, "take_master_seat", { campaignId: second.id })).body).error).toMatchObject({ code: "HARNESS_SINGLEPLAYER" })
    })
})

describe("create_campaign pelo terminal", () => {
    it("nasce com o mestre no terminal, sem convite; a web recusa convite e entrada; a auditoria leva via mcp e o token mascarado", async () => {
        const created = toolOutput((await call(OWNER_TOKEN, "create_campaign", { name: "Brumas", rigor: "narrativo" })).body) as { id: string; masterEngine: string }
        expect(created.masterEngine).toBe("harness")
        const doc = await MaddoxCampaignModel.findById(created.id).select("+invite.token masterEngine masterSeat").lean<{ invite?: { token?: string | null }; masterEngine: string; masterSeat: { userId: string } }>()
        expect(doc?.invite?.token ?? null).toBeNull()
        expect(doc?.masterSeat.userId).toBe(owner)

        await expect(campaigns.getInviteLink(created.id, owner)).rejects.toMatchObject({ code: "HARNESS_SINGLEPLAYER", status: 409 })
        await expect(campaigns.rotateInvite(created.id, owner)).rejects.toMatchObject({ code: "HARNESS_SINGLEPLAYER" })

        const creation = audits.find((entry) => entry.acao === "CRIAR")
        expect(creation?.origin).toEqual({ via: "mcp", token: "dndicas_mcp_…abcd" })
    })

    it("cada chamada sobre a campanha marca a presença pelo terminal e renova o sinal do mestre", async () => {
        const created = toolOutput((await call(OWNER_TOKEN, "create_campaign", { name: "Brumas", rigor: "narrativo" })).body) as { id: string }
        await MaddoxCampaignModel.updateOne({ _id: created.id }, { $set: { "masterSeat.lastSeenAt": new Date(0) } })
        expect(isMcpPresent(created.id, owner)).toBe(false)
        await call(OWNER_TOKEN, "get_campaign", { campaignId: created.id })
        expect(isMcpPresent(created.id, owner)).toBe(true)
        const doc = await MaddoxCampaignModel.findById(created.id).select("masterSeat").lean<{ masterSeat: { lastSeenAt: Date } }>()
        expect(new Date(doc!.masterSeat.lastSeenAt).getTime()).toBeGreaterThan(Date.now() - 5_000)
    })

    it("start_campaign com o Maddox indisponível: 409 MADDOX_UNAVAILABLE e a campanha segue no lobby", async () => {
        const created = toolOutput((await call(OWNER_TOKEN, "create_campaign", { name: "Brumas", rigor: "narrativo" })).body) as { id: string }
        await MaddoxCampaignModel.updateOne({ _id: created.id }, { $set: { "scenarioInterview.status": "done" } })
        const member = await MaddoxCampaignMemberModel.findOne({ campaignId: created.id, userId: owner }).lean()
        const character = await MaddoxCharacterModel.create({ campaignId: created.id, memberId: member!._id, userId: owner, name: "Lyra", interview: { status: "done", scriptVersion: 0 } })
        await MaddoxCampaignMemberModel.updateOne({ _id: member!._id }, { $set: { characterId: character._id } })
        const { maddoxAvailability } = await import("@/features/maddox/server/settings")
        vi.mocked(maddoxAvailability).mockResolvedValueOnce({ available: false, reason: "O Agente Maddox está desligado." })
        expect(toolOutput((await call(OWNER_TOKEN, "start_campaign", { campaignId: created.id })).body).error).toMatchObject({ code: "MADDOX_UNAVAILABLE" })
        expect((await MaddoxCampaignModel.findById(created.id).lean())?.status).toBe("lobby")
    })

    it("ferramenta do mestre numa campanha com o Maddox do servidor: MASTER_ENGINE_SERVER", async () => {
        const created = await campaigns.createCampaign({ name: "Mesa web", rigor: "narrativo" }, owner)
        const result = toolOutput((await call(OWNER_TOKEN, "get_master_task", { campaignId: created.id })).body)
        expect(result.error).toMatchObject({ code: "MASTER_ENGINE_SERVER" })
    })
})
