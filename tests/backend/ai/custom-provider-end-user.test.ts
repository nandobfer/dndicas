import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * DND-80: provedor customizado (Kado, OpenAI compatible) com o identificador do usuário final ligado. O caminho é o real:
 * a fachada `@/lib/ai/stream` → `prepareModel` da biblioteca → `fetch` simulado. Só o cadastro (Mongo) é trocado por
 * um dublê. O corpo enviado leva o SHA-256 do id do usuário do app (`aiEndUser`); sem usuário, o id fixo de sistema
 * pelo gancho do app (`appIaServerHooks`). Nunca há rede.
 */

const store = vi.hoisted(() => ({ docs: [] as Record<string, unknown>[] }))

vi.mock("@nandobfer/integracoes/modules/integrations/ia/custom/model", () => ({
    AiCustomProvider: {
        find: () => ({ sort: () => ({ lean: async () => store.docs.map((doc) => ({ ...doc })) }) }),
        findOne: ({ slug }: { slug: string }) => ({ lean: async () => store.docs.find((doc) => doc.slug === slug) ?? null }),
        updateOne: async () => undefined,
    },
}))

const { defineIntegration } = await import("@nandobfer/integracoes")
const { createTestRuntime } = await import("@nandobfer/integracoes/testing")
const { configureIaServer } = await import("@nandobfer/integracoes/ia/server")
const { invalidateCustomProviders, customProviderDefinition } = await Promise.all([
    import("@nandobfer/integracoes/modules/integrations/ia/custom/server"),
    import("@nandobfer/integracoes/modules/integrations/ia/custom/pure"),
]).then(([server, pure]) => ({ invalidateCustomProviders: server.invalidateCustomProviders, customProviderDefinition: pure.customProviderDefinition }))
const { appIaServerHooks } = await import("@/lib/integrations/ia-hooks")
const { AI_SYSTEM_END_USER, aiEndUser, aiEndUserOf } = await import("@/lib/ai/end-user")
const { prepareModel } = await import("@/lib/ai/stream")
const { generateText } = await import("ai")

const SLUG = "kado"
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")
const hub = defineIntegration({ id: "ai_providers", name: "Provedores de IA", description: "Hub", path: "provedores-ia", streamsDebugOverPusher: true, publicFields: [], secretFields: [] })

const completion = () =>
    Response.json({ id: "c1", object: "chat.completion", created: 1, model: "kado", choices: [{ index: 0, message: { role: "assistant", content: "oi" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } })

let fetchMock: ReturnType<typeof vi.spyOn>

function bodyOf(call: number): Record<string, unknown> {
    const [url, init] = fetchMock.mock.calls[call]! as [unknown, RequestInit]
    expect(String(url)).toBe("https://api.kado.so/v1/chat/completions")
    return JSON.parse(String(init.body)) as Record<string, unknown>
}

async function generate(request: { endUser?: string | null; sessionKey?: string } = {}) {
    const prepared = await prepareModel({ provider: `custom-${SLUG}`, model: "kado", sessionKey: request.sessionKey ?? null, endUser: request.endUser, consumption: { origin: "maddox-narration" } })
    try {
        await generateText({ model: prepared.model, prompt: "olá" })
    } finally {
        await prepared.dispose()
    }
}

beforeEach(() => {
    const now = new Date("2026-12-04T12:00:00Z")
    store.docs = [{ slug: SLUG, name: "Kado", baseUrl: "https://api.kado.so/v1", manualModels: [{ id: "kado" }], endUserId: { enabled: true, field: "safety_identifier" }, fallbackEndUserId: "reserva-do-provedor", createdAt: now, updatedAt: now }]
    createTestRuntime({ integrations: [hub, customProviderDefinition({ slug: SLUG, name: "Kado", baseUrl: "https://api.kado.so/v1" })] })
    invalidateCustomProviders()
    configureIaServer(appIaServerHooks)
    fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => completion())
})

afterEach(() => {
    vi.restoreAllMocks()
    configureIaServer({})
})

describe("DND-80 — safety_identifier do Kado pelo usuário do app", () => {
    it("o mesmo usuário, em campanhas/sessões diferentes e com caixa ou espaços diferentes, envia sempre o mesmo hash", async () => {
        await generate({ endUser: aiEndUserOf("6a00000000000000000000aa"), sessionKey: "maddox:c1:narrator" })
        await generate({ endUser: aiEndUserOf(" 6A00000000000000000000AA "), sessionKey: "maddox:c2:narrator" })
        const first = bodyOf(0)
        expect(first.safety_identifier).toBe(sha256("6a00000000000000000000aa"))
        expect(bodyOf(1).safety_identifier).toBe(first.safety_identifier)
        // Nunca o id cru no corpo.
        expect(JSON.stringify(first)).not.toContain("6a00000000000000000000aa")
    })

    it("dois usuários diferentes enviam valores diferentes; o visitante anônimo vale como um usuário próprio", async () => {
        await generate({ endUser: aiEndUserOf("6a00000000000000000000aa") })
        await generate({ endUser: aiEndUserOf("6a00000000000000000000bb") })
        await generate({ endUser: aiEndUser({ kind: "anonymous", anonymousId: "AbC123" }) })
        const values = [0, 1, 2].map((call) => bodyOf(call).safety_identifier)
        expect(new Set(values).size).toBe(3)
        expect(values[2]).toBe(sha256("anon:AbC123"))
    })

    it("sem usuário (rotina, Personagem Opex sem dono): o gancho do app manda o id fixo de sistema, não o id de reserva", async () => {
        await generate()
        await generate({ endUser: aiEndUserOf("opex:6a00000000000000000000cc") })
        expect(bodyOf(0).safety_identifier).toBe(sha256(AI_SYSTEM_END_USER))
        expect(bodyOf(1).safety_identifier).toBe(sha256(AI_SYSTEM_END_USER))
        expect(bodyOf(0).safety_identifier).not.toBe(sha256("reserva-do-provedor"))
    })

    it("com o identificador desligado no provedor, o corpo não muda", async () => {
        store.docs[0]!.endUserId = { enabled: false, field: "safety_identifier" }
        invalidateCustomProviders()
        await generate({ endUser: aiEndUserOf("6a00000000000000000000aa") })
        expect(bodyOf(0)).not.toHaveProperty("safety_identifier")
    })
})
