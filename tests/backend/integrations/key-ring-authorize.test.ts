import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { MongoMemoryServer } from "mongodb-memory-server"
import { clearDb, startDb, stopDb } from "../engramind/helpers"

const access = vi.hoisted(() => ({ effective: new Set<string>() }))
vi.mock("@/lib/db", async (importOriginal) => (await import("../engramind/helpers")).libDbMock(importOriginal))
vi.mock("@/features/perfix/server/access", () => ({ requestAccess: vi.fn(async () => ({ userId: "u1", effective: access.effective })) }))

import { integrations } from "@/lib/integrations/runtime"
import { invalidateStoredIntegrations } from "@/lib/integrations/store"

/**
 * DND-79 (F6): as rotas do chaveiro (`/api/ai/providers/<provedor>/keys...`) são do hub "Provedores de IA" na
 * biblioteca, mas a autorização segue o provedor da URL: o delegado do Gemini administra as chaves do Gemini; a
 * permissão do hub (`integrations.ai.*`) sozinha não abre o chaveiro de um provedor antigo.
 */

let mongo: MongoMemoryServer | undefined
beforeAll(async () => {
    mongo = await startDb("key_ring_authorize_test")
}, 60_000)
afterAll(async () => stopDb(mongo), 30_000)
beforeEach(async () => {
    await clearDb()
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 5).toString("base64"))
    vi.stubEnv("GOOGLE_API_KEY", "")
    invalidateStoredIntegrations()
})

const { GET, POST } = integrations.nextHandlers("ai")
const call = (handler: typeof GET, method: "GET" | "POST", path: string[], body?: unknown) =>
    handler(
        new Request(`http://dndicas.test/api/ai/${path.join("/")}`, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) }),
        { params: Promise.resolve({ path }) },
    )
const as = (...keys: string[]) => {
    access.effective = new Set(keys)
}

describe("chaveiro dos provedores autorizado pelo provedor da URL", () => {
    it("o delegado do Gemini lista e cadastra as chaves do Gemini", async () => {
        as("integrations.access", "integrations.ai_gemini.view", "integrations.ai_gemini.edit")
        expect((await call(GET, "GET", ["providers", "gemini", "keys"])).status).toBe(200)
        const created = await call(POST, "POST", ["providers", "gemini", "keys"], { name: "Principal", secret: "AIza-teste-123" })
        expect(created.status).toBe(200)
    })

    it("o delegado do Gemini não mexe nas chaves da OpenAI", async () => {
        as("integrations.access", "integrations.ai_gemini.view", "integrations.ai_gemini.edit")
        expect([403, 404]).toContain((await call(GET, "GET", ["providers", "openai", "keys"])).status)
        expect([403, 404]).toContain((await call(POST, "POST", ["providers", "openai", "keys"], { name: "x", secret: "sk-x" })).status)
    })

    it("a permissão do hub sozinha não abre o chaveiro de um provedor antigo, mas abre o de um provedor novo", async () => {
        as("integrations.access", "integrations.ai.view", "integrations.ai.edit")
        expect([403, 404]).toContain((await call(GET, "GET", ["providers", "gemini", "keys"])).status)
        expect([403, 404]).toContain((await call(POST, "POST", ["providers", "gemini", "keys"], { name: "x", secret: "AIza-x" })).status)
        expect((await call(GET, "GET", ["providers", "command-code", "keys"])).status).toBe(200)
    })
})
