import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { MongoMemoryServer } from "mongodb-memory-server"
import { clearDb, startDb, stopDb } from "../engramind/helpers"

vi.mock("@/lib/db", async (importOriginal) => (await import("../engramind/helpers")).libDbMock(importOriginal))
const access = vi.hoisted(() => ({ effective: new Set<string>(["integrations.access", "integrations.ai_gemini.view"]) }))
vi.mock("@/features/perfix/server/access", () => ({ requestAccess: vi.fn(async () => ({ userId: "u1", effective: access.effective })) }))

import { Integration } from "@/lib/db/models/Integration"
import { invalidateStoredIntegrations } from "@/lib/integrations/store"
import { LEGACY_ENV_KEY_ID, isLegacyEnvBox, withLegacyEnvKeys } from "@/lib/integrations/legacy-ai-keys"
import { LEGACY_ENV_KEY_ROW_NOTICE } from "@/lib/integrations/legacy-env-key-row"
import { integrations } from "@/lib/integrations/runtime"
import { createGeminiProvider, listGeminiModels } from "@/lib/ai/gemini"

/**
 * DND-79 (F3): instalação que usava o Gemini só com `GOOGLE_API_KEY`, sem `INTEGRATIONS_ENCRYPTION_KEY`. O chaveiro da
 * biblioteca lê o banco; sem cofre a migração não grava a chave. A leitura das configurações acrescenta a chave do
 * `.env` em memória, e a geração e a listagem continuam funcionando, sem gravar o segredo.
 */

let mongo: MongoMemoryServer | undefined
beforeAll(async () => {
    mongo = await startDb("legacy_ai_keys_test")
}, 60_000)
afterAll(async () => stopDb(mongo), 30_000)

const fetchMock = vi.fn()

beforeEach(async () => {
    await clearDb()
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "")
    vi.stubEnv("GOOGLE_API_KEY", "AIza-do-env")
    invalidateStoredIntegrations()
    fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ models: [{ name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", supportedGenerationMethods: ["generateContent"] }] }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
})

describe("GOOGLE_API_KEY sem cofre (Gemini)", () => {
    it("a listagem de modelos usa a chave do .env", async () => {
        const models = await listGeminiModels()
        expect(models.map((model) => model.id)).toContain("gemini-2.5-flash")
        const headers = new Headers(fetchMock.mock.calls[0]![1]?.headers)
        expect(headers.get("x-goog-api-key")).toBe("AIza-do-env")
    })

    it("a geração cria o provedor com a chave do .env", async () => {
        const created = await createGeminiProvider()
        expect(created.currentKeyId()).toBe(LEGACY_ENV_KEY_ID)
    })

    it("nada é gravado no banco", async () => {
        await listGeminiModels()
        expect(await Integration.collection.findOne({ integrationId: "ai_gemini" })).toBeNull()
    })

    it("o segredo limpo pelo administrador e o chaveiro salvo desligam o fallback", async () => {
        await Integration.collection.insertOne({ integrationId: "ai_gemini", publicValues: {}, secretValues: { apiKey: null } } as never)
        invalidateStoredIntegrations()
        await expect(createGeminiProvider()).rejects.toThrow(/sem chave de API ativa/)
        const docs = withLegacyEnvKeys([{ integrationId: "ai_gemini", publicValues: {}, secretValues: {}, apiKeys: [] }])
        expect(docs[0]!.apiKeys).toEqual([])
    })

    it("a caixa sintética só leva o nome da variável", () => {
        const [doc] = withLegacyEnvKeys([])
        const secret = doc!.apiKeys![0]!.secret
        expect(isLegacyEnvBox(secret)).toBe(true)
        expect(JSON.stringify(doc)).not.toContain("AIza-do-env")
    })

    it("o editor sabe que a chave em uso vem do .env (somente leitura), sem receber o valor", async () => {
        const { GET } = integrations.nextHandlers("integrations")
        const status = async () => {
            const response = await GET(new Request("http://dndicas.test/api/integrations/ai_gemini/legacy-env-key"), { params: Promise.resolve({ path: ["ai_gemini", "legacy-env-key"] }) })
            expect(response.status).toBe(200)
            const text = await response.text()
            expect(text).not.toContain("AIza-do-env")
            return (JSON.parse(text) as { data: { inUse: boolean; envName: string } }).data
        }
        // Sem cofre: não dá para cadastrar chave nova (o aviso diz o pré-requisito).
        expect(await status()).toEqual({ inUse: true, envName: "GOOGLE_API_KEY", canReplace: false })
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"))
        expect(await status()).toMatchObject({ inUse: true, canReplace: true })
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "")

        await Integration.collection.insertOne({ integrationId: "ai_gemini", publicValues: {}, secretValues: {}, apiKeys: [] } as never)
        invalidateStoredIntegrations()
        expect(await status()).toEqual({ inUse: false, envName: "GOOGLE_API_KEY", canReplace: false })
    })

    it("o chaveiro mostra a chave do .env como principal em uso (não \"Não configurado\") e recusa ações nela", async () => {
        const { GET, PATCH, DELETE } = await import("@/app/api/ai/[...path]/route")
        access.effective = new Set(["integrations.access", "integrations.ai_gemini.view", "integrations.ai_gemini.edit"])
        const keys = await GET(new Request("http://dndicas.test/api/ai/providers/gemini/keys"), { params: Promise.resolve({ path: ["providers", "gemini", "keys"] }) })
        expect(keys.status).toBe(200)
        const text = await keys.text()
        expect(text).not.toContain("AIza-do-env")
        expect(JSON.parse(text)).toMatchObject({ data: [{ id: LEGACY_ENV_KEY_ID, primary: true, active: true, name: expect.stringContaining("somente leitura"), billingNotices: [LEGACY_ENV_KEY_ROW_NOTICE] }] })

        const rename = await PATCH(new Request(`http://dndicas.test/api/ai/providers/gemini/keys/${LEGACY_ENV_KEY_ID}`, { method: "PATCH", body: JSON.stringify({ name: "x" }), headers: { "content-type": "application/json" } }), {
            params: Promise.resolve({ path: ["providers", "gemini", "keys", LEGACY_ENV_KEY_ID] }),
        })
        expect(rename.status).toBe(409)
        const remove = await DELETE(new Request(`http://dndicas.test/api/ai/providers/gemini/keys/${LEGACY_ENV_KEY_ID}`, { method: "DELETE" }), {
            params: Promise.resolve({ path: ["providers", "gemini", "keys", LEGACY_ENV_KEY_ID] }),
        })
        expect(remove.status).toBe(409)
        // Sem cofre, a recusa diz o pré-requisito em vez de mandar cadastrar outra chave.
        const message = ((await remove.json()) as { error: string }).error
        expect(message).toContain("INTEGRATIONS_ENCRYPTION_KEY")
        expect(message).not.toContain("Cadastre uma chave")
        // Sem permissão de editar o Gemini, a recusa é de autorização, não o 409.
        access.effective = new Set(["integrations.access", "integrations.ai_gemini.view"])
        const denied = await DELETE(new Request(`http://dndicas.test/api/ai/providers/gemini/keys/${LEGACY_ENV_KEY_ID}`, { method: "DELETE" }), {
            params: Promise.resolve({ path: ["providers", "gemini", "keys", LEGACY_ENV_KEY_ID] }),
        })
        expect(denied.status).toBe(403)
        access.effective = new Set(["integrations.access", "integrations.ai_gemini.view"])
        // A configuração efetiva usa a mesma chave.
        expect((await createGeminiProvider()).currentKeyId()).toBe(LEGACY_ENV_KEY_ID)
    })

    it("transição para a primeira chave gravada: nunca duas principais na mesma lista", async () => {
        const { GET } = await import("@/app/api/ai/[...path]/route")
        const legacy = await import("@/lib/integrations/legacy-ai-keys")
        access.effective = new Set(["integrations.access", "integrations.ai_gemini.view"])
        // A outra aba grava a primeira chave entre a consulta do fallback e a leitura do chaveiro pela biblioteca.
        const at = new Date()
        const original = legacy.legacyEnvKeyStatus
        const statusSpy = vi.spyOn(legacy, "legacyEnvKeyStatus").mockImplementation(async (integrationId) => {
            const status = await original(integrationId)
            await Integration.collection.updateOne(
                { integrationId: "ai_gemini" },
                { $set: { apiKeys: [{ id: "key_1", name: "Primeira", secret: { v: 1, iv: "a", tag: "b", ct: "c" }, createdAt: at, updatedAt: at, createdBy: "u1" }], activeApiKeyId: "key_1", selectedApiKeyIds: ["key_1"], publicValues: {}, secretValues: {} } },
                { upsert: true },
            )
            invalidateStoredIntegrations()
            return status
        })
        const response = await GET(new Request("http://dndicas.test/api/ai/providers/gemini/keys"), { params: Promise.resolve({ path: ["providers", "gemini", "keys"] }) })
        statusSpy.mockRestore()
        const { data } = (await response.json()) as { data: { id: string; primary: boolean }[] }
        expect(data.map((key) => key.id)).toEqual(["key_1"])
        expect(data.filter((key) => key.primary)).toHaveLength(1)
    })
})
