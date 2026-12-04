import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * DND-81: os agentes de texto aceitam a lista completa de provedores do registro (fixos e customizados OpenAI
 * compatible). A única restrição é o OpenCode no Agente Opex e no "Entender com IA" (não executa as ferramentas do app).
 */

const store = new Map<string, { feature: string; settings: Record<string, unknown>; updatedAt: Date; updatedBy: string }>()
const statuses = vi.fn(async () => [
    { id: "gemini", configured: true, connected: true },
    { id: "command-code", configured: true, connected: true },
    { id: "vercel-gateway", configured: true, connected: true },
    { id: "custom-kado", configured: true, connected: true },
])
const listAiModels = vi.fn(async (provider: string) => [{ id: `${provider}-model`, name: "Modelo", variants: ["high"] }])

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR" } }))
vi.mock("@/lib/db/models/Ai", () => ({
    AiFeatureSetting: {
        findOne: ({ feature }: { feature: string }) => ({ lean: async () => store.get(feature) ?? null }),
        updateOne: async ({ feature }: { feature: string }, update: { $set: { settings: Record<string, unknown>; updatedAt: Date; updatedBy: string } }) => {
            store.set(feature, { feature, ...update.$set })
        },
    },
}))
vi.mock("@/lib/ai/catalog", () => ({ getAiProviderStatuses: statuses, listAiModels, listAiAgents: vi.fn(async () => []), listAiImageModels: vi.fn(async () => []) }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock("@/features/opex-agent/server/tools/registry", () => ({ opexToolMetas: () => [] }))

const { DEFAULT_OPEX_AGENT_SETTINGS, opexAgentSettingsSchema } = await import("@/features/opex-agent/schemas")
const { DEFAULT_ENTITY_UNDERSTANDING_SETTINGS, DEFAULT_ENTITY_IMPORT_SETTINGS, entityUnderstandingSettingsSchema, entityImportSettingsSchema } = await import("@/features/ai/schemas")
const { saveOpexSettings, getOpexSettings } = await import("@/features/opex-agent/server/settings")
const { saveEntityUnderstandingSettings, getEntityUnderstandingSettings, saveEntityImportSettings, getEntityImportSettings } = await import("@/features/ai/server/settings")
const { opexFileDelivery } = await import("@/features/opex-agent/files")

const main = (provider: string) => ({ provider, model: `${provider}-model`, variant: "high", temperature: 0.4, maxOutputTokens: 1024 }) as never
const opex = (provider: string) => ({ ...DEFAULT_OPEX_AGENT_SETTINGS, enabled: true, main: main(provider), title: { provider, model: `${provider}-model`, variant: null } as never })
const understanding = (provider: string) => ({ ...DEFAULT_ENTITY_UNDERSTANDING_SETTINGS, enabled: true, main: main(provider) })
const providerIssue = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) => result.error?.issues.find((issue) => issue.path.join(".") === "main.provider")?.message

describe("Agente Opex e Entender com IA: lista completa com o OpenCode recusado pelo motivo", () => {
    it.each(["gemini", "opencode-go", "command-code", "vercel-gateway", "custom-kado"])("aceita %s", (provider) => {
        expect(opexAgentSettingsSchema.safeParse(opex(provider)).success).toBe(true)
        expect(entityUnderstandingSettingsSchema.safeParse(understanding(provider)).success).toBe(true)
    })

    it("recusa o OpenCode com o motivo da restrição", () => {
        expect(providerIssue(opexAgentSettingsSchema.safeParse(opex("opencode")))).toBe("OpenCode: não executa as ferramentas do app neste agente")
        expect(providerIssue(entityUnderstandingSettingsSchema.safeParse(understanding("opencode")))).toBe("OpenCode: não executa as ferramentas do app neste agente")
    })

    it("recusa provedor inexistente e o JEV (não gera texto) no campo provider", () => {
        for (const provider of ["inexistente", "jev"]) {
            expect(providerIssue(opexAgentSettingsSchema.safeParse(opex(provider)))).toBe("Provedor inválido")
            expect(providerIssue(entityUnderstandingSettingsSchema.safeParse(understanding(provider)))).toBe("Provedor inválido")
        }
    })
})

describe("Importador 5etools aceita provedor customizado", () => {
    it("valida custom e recusa inexistente", () => {
        expect(entityImportSettingsSchema.safeParse({ ...DEFAULT_ENTITY_IMPORT_SETTINGS, enabled: true, provider: "custom-kado", model: "custom-kado-model" }).success).toBe(true)
        expect(entityImportSettingsSchema.safeParse({ ...DEFAULT_ENTITY_IMPORT_SETTINGS, enabled: true, provider: "inexistente", model: "x" }).success).toBe(false)
    })
})

describe("salvar e reler com os provedores antes ausentes", () => {
    beforeEach(() => store.clear())

    it.each(["command-code", "vercel-gateway", "custom-kado"])("Agente Opex com %s", async (provider) => {
        await saveOpexSettings(opex(provider) as never, "admin-1")
        const dto = await getOpexSettings()
        expect(dto.isDefault).toBe(false)
        expect(dto.settings.main).toEqual({ provider, model: `${provider}-model`, variant: "high", temperature: 0.4, maxOutputTokens: 1024 })
        expect(dto.settings.title.provider).toBe(provider)
        expect(dto.availability.available).toBe(true)
    })

    it.each(["command-code", "vercel-gateway", "custom-kado"])("Entender com IA com %s", async (provider) => {
        await saveEntityUnderstandingSettings(understanding(provider), "admin-1")
        const dto = await getEntityUnderstandingSettings()
        expect(dto.isDefault).toBe(false)
        expect(dto.settings.main.provider).toBe(provider)
        expect(dto.availability.available).toBe(true)
    })

    it("Importador 5etools com provedor customizado", async () => {
        await saveEntityImportSettings({ ...DEFAULT_ENTITY_IMPORT_SETTINGS, enabled: true, provider: "custom-kado", model: "custom-kado-model" }, "admin-1")
        const dto = await getEntityImportSettings()
        expect(dto.isDefault).toBe(false)
        expect(dto.settings.provider).toBe("custom-kado")
    })
})

describe("arquivos do chat do Opex nos provedores sem tabela própria", () => {
    it.each(["custom-kado", "vercel-gateway", "command-code"] as const)("%s recebe texto inline e imagem só como referência", (provider) => {
        expect(opexFileDelivery(provider, "text", 100)).toBe("inline-text")
        expect(opexFileDelivery(provider, "image", 100)).toBe("reference")
    })

    it("Gemini continua recebendo a imagem como conteúdo", () => {
        expect(opexFileDelivery("gemini", "image", 100)).toBe("content")
    })
})
