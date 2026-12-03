import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import type { MongoMemoryServer } from "mongodb-memory-server"
import { clearDb, startDb, stopDb } from "../engramind/helpers"

vi.mock("@/lib/db", async (importOriginal) => (await import("../engramind/helpers")).libDbMock(importOriginal))
import { encryptSecret } from "@/lib/crypto/secretBox"
import { Integration } from "@/lib/db/models/Integration"
import { AccessAudit, AccessRole } from "@/features/perfix/server/models"
import { migrateGoogleAuthToAuth } from "@/lib/db/migrations/google-auth-to-auth"
import { migrateAiApiKeysToKeyRing, MIGRATED_API_KEY_NAME } from "@/lib/db/migrations/ai-api-key-to-key-ring"
import { migratePerfixIntegrationPermissions } from "@/lib/db/migrations/perfix-integration-permissions"

/**
 * Pontes de dados da DND-79 para a biblioteca `@nandobfer/integracoes`: nenhuma decifra segredo (a caixa é copiada
 * byte a byte), todas são idempotentes e as de execução única gravam marca em `migration_marks`.
 */

const KEY = Buffer.alloc(32, 9).toString("base64")
let mongo: MongoMemoryServer | undefined

beforeAll(async () => {
    mongo = await startDb("integrations_library_migrations_test")
}, 60_000)
afterAll(async () => stopDb(mongo), 30_000)
beforeEach(async () => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY)
    await clearDb()
})

const raw = (integrationId: string) => Integration.collection.findOne({ integrationId }) as Promise<Record<string, any> | null>

describe("M2 google-auth-to-auth", () => {
    it("copia o clientId e a caixa do clientSecret sem decifrar e grava os métodos e a sessão de antes", async () => {
        const box = encryptSecret("segredo-google")
        await Integration.collection.insertOne({ integrationId: "google_auth", publicValues: { clientId: "id.apps.googleusercontent.com" }, secretValues: { clientSecret: box } } as never)

        const result = await migrateGoogleAuthToAuth()

        expect(result.copied).toEqual(["clientId", "clientSecret"])
        const auth = await raw("auth")
        expect(auth?.publicValues).toMatchObject({ clientId: "id.apps.googleusercontent.com", emailPasswordEnabled: true, googleEnabled: true, sessionMaxAgeDays: 7300, sessionUpdateAgeDays: 30 })
        expect(auth?.secretValues.clientSecret).toEqual(box)
        // O legado fica no banco (rollback).
        expect(await raw("google_auth")).not.toBeNull()
    })

    it("não sobrescreve o que já existe na Autenticação e roda uma vez só (marca)", async () => {
        await Integration.collection.insertOne({ integrationId: "google_auth", publicValues: { clientId: "antigo" }, secretValues: { clientSecret: encryptSecret("antigo") } } as never)
        await Integration.collection.insertOne({ integrationId: "auth", publicValues: { clientId: "novo", googleEnabled: false }, secretValues: {} } as never)

        await migrateGoogleAuthToAuth()
        const auth = await raw("auth")
        expect(auth?.publicValues.clientId).toBe("novo")
        expect(auth?.publicValues.googleEnabled).toBe(false)
        expect(auth?.secretValues.clientSecret).toBeDefined()

        await Integration.collection.updateOne({ integrationId: "auth" }, { $unset: { "secretValues.clientSecret": "" } })
        expect((await migrateGoogleAuthToAuth()).copied).toEqual([])
        expect((await raw("auth"))?.secretValues.clientSecret).toBeUndefined()
        expect(await mongoose.connection.collection("migration_marks").findOne({ _id: "google-auth-to-auth" as never })).not.toBeNull()
    })

    it("sem Autenticação Google, cria a Autenticação com os padrões de antes", async () => {
        await migrateGoogleAuthToAuth()
        const auth = await raw("auth")
        expect(auth?.publicValues).toEqual({ emailPasswordEnabled: true, googleEnabled: true, sessionMaxAgeDays: 7300, sessionUpdateAgeDays: 30 })
        expect(auth?.secretValues).toEqual({})
    })
})

describe("M3 ai-api-key-to-key-ring", () => {
    it("a chave única vira a principal do chaveiro (mesma caixa) e o legado fica intacto", async () => {
        const box = encryptSecret("sk-ant-123")
        await Integration.collection.insertOne({ integrationId: "ai_anthropic", publicValues: {}, secretValues: { apiKey: box }, updatedBy: "admin-1" } as never)

        expect(await migrateAiApiKeysToKeyRing()).toBe(1)
        const doc = await raw("ai_anthropic")
        expect(doc?.apiKeys).toHaveLength(1)
        expect(doc?.apiKeys[0]).toMatchObject({ name: MIGRATED_API_KEY_NAME, secret: box, createdBy: "admin-1" })
        expect(doc?.activeApiKeyId).toBe(doc?.apiKeys[0].id)
        expect(doc?.secretValues.apiKey).toEqual(box)
    })

    it("idempotente: documento com chaveiro, sem chave ou com chave limpa não muda", async () => {
        await Integration.collection.insertMany([
            { integrationId: "ai_gemini", publicValues: {}, secretValues: { apiKey: encryptSecret("g") }, apiKeys: [] },
            { integrationId: "ai_openai", publicValues: {}, secretValues: { apiKey: null } },
            { integrationId: "ai_deepseek", publicValues: {}, secretValues: {} },
        ] as never)
        expect(await migrateAiApiKeysToKeyRing()).toBe(0)
        await Integration.collection.insertOne({ integrationId: "ai_jev", publicValues: {}, secretValues: { apiKey: encryptSecret("j") } } as never)
        expect(await migrateAiApiKeysToKeyRing()).toBe(1)
        expect(await migrateAiApiKeysToKeyRing()).toBe(0)
        expect((await raw("ai_gemini"))?.apiKeys).toEqual([])
    })
})

describe("M3 — Gemini pelo GOOGLE_API_KEY legado", () => {
    it("sem chave no banco, a variável vira a chave principal (cifrada) e o chaveiro resolve a chave real", async () => {
        vi.stubEnv("GOOGLE_API_KEY", "AIza-legado")
        expect(await migrateAiApiKeysToKeyRing()).toBe(1)
        const doc = await raw("ai_gemini")
        expect(doc?.apiKeys).toHaveLength(1)
        expect(doc?.apiKeys[0].secret).toEqual(expect.objectContaining({ v: 1 }))
        expect(JSON.stringify(doc)).not.toContain("AIza-legado")
        expect(doc?.activeApiKeyId).toBe(doc?.apiKeys[0].id)

        // Caminho real: o chaveiro da biblioteca decifra e devolve a chave do .env.
        await import("@/lib/integrations/runtime")
        const { invalidateStoredIntegrations } = await import("@/lib/integrations/store")
        invalidateStoredIntegrations()
        const { getPrimaryAiProviderKey } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/api-keys")
        expect((await getPrimaryAiProviderKey("ai_gemini"))?.apiKey).toBe("AIza-legado")
        // Idempotente.
        expect(await migrateAiApiKeysToKeyRing()).toBe(0)
    })

    it("respeita o segredo limpo pelo administrador e o chaveiro já configurado", async () => {
        vi.stubEnv("GOOGLE_API_KEY", "AIza-legado")
        await Integration.collection.insertOne({ integrationId: "ai_gemini", publicValues: {}, secretValues: { apiKey: null } } as never)
        expect(await migrateAiApiKeysToKeyRing()).toBe(0)
        expect((await raw("ai_gemini"))?.apiKeys).toBeUndefined()
        await Integration.collection.updateOne({ integrationId: "ai_gemini" }, { $set: { apiKeys: [] }, $unset: { "secretValues.apiKey": "" } })
        expect(await migrateAiApiKeysToKeyRing()).toBe(0)
        expect((await raw("ai_gemini"))?.apiKeys).toEqual([])
    })

    it("sem INTEGRATIONS_ENCRYPTION_KEY não grava nada (o log avisa) e importa no boot seguinte com a chave", async () => {
        vi.stubEnv("GOOGLE_API_KEY", "AIza-legado")
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "")
        expect(await migrateAiApiKeysToKeyRing()).toBe(0)
        expect(await raw("ai_gemini")).toBeNull()
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY)
        expect(await migrateAiApiKeysToKeyRing()).toBe(1)
    })
})

describe("M4 perfix-integration-permissions", () => {
    const role = (slug: string, permissoes: string[]) => AccessRole.create({ slug, nome: slug, descricao: "", cor: "#fff", permissoes, ativo: true, version: 1 })

    it("acrescenta as chaves novas a quem tinha as antigas, sem tirar nada, com auditoria e marca", async () => {
        const suporte = await role("suporte", ["integrations.access", "integrations.google_auth.view", "integrations.google_auth.edit", "integrations.ai_gemini.view"])
        const admin = await role("admin", ["*"])
        const comum = await role("comum", ["maddox.play"])

        const granted = await migratePerfixIntegrationPermissions()

        expect(granted).toEqual([String(suporte._id)])
        const after = await AccessRole.findById(suporte._id).lean()
        expect(after?.permissoes).toEqual(expect.arrayContaining(["integrations.google_auth.view", "integrations.auth.view", "integrations.auth.edit", "integrations.ai_gemini.view"]))
        expect(after?.permissoes).not.toContain("integrations.ai.view")
        expect(after?.permissoes).not.toContain("integrations.termos.view")
        expect((await AccessRole.findById(admin._id).lean())?.permissoes).toEqual(["*"])
        expect((await AccessRole.findById(comum._id).lean())?.permissoes).toEqual(["maddox.play"])
        expect(await AccessAudit.countDocuments({ action: "migration.perfix-integration-permissions" })).toBe(1)

        // Marca: o administrador tira a chave nova e ela não volta no próximo boot.
        await AccessRole.updateOne({ _id: suporte._id }, { $pull: { permissoes: "integrations.auth.edit" } })
        expect(await migratePerfixIntegrationPermissions()).toEqual([])
        expect((await AccessRole.findById(suporte._id).lean())?.permissoes).not.toContain("integrations.auth.edit")
    })

    it("concessão restrita a um provedor de IA continua restrita: edita o Gemini, mas não os outros provedores nem os agentes", async () => {
        const { getIntegrationDef } = await import("@/lib/integrations/catalog")
        const { canOnIntegration } = await import("@/lib/integrations/authorize")
        const gemini = await role("gemini", ["integrations.access", "integrations.ai_gemini.view", "integrations.ai_gemini.edit"])

        expect(await migratePerfixIntegrationPermissions()).toEqual([])
        const permissoes = new Set((await AccessRole.findById(gemini._id).lean())!.permissoes)
        expect(permissoes).toEqual(new Set(["integrations.access", "integrations.ai_gemini.view", "integrations.ai_gemini.edit"]))

        const canEdit = (id: string) => canOnIntegration(permissoes, "edit", getIntegrationDef(id) as never)
        expect(canEdit("ai_gemini")).toBe(true)
        for (const id of ["ai_openai", "ai_anthropic", "ai_command_code", "ai_providers", "ai"]) expect(canEdit(id), id).toBe(false)
    })
})
