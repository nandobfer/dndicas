import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { MongoMemoryServer } from "mongodb-memory-server"
import { clearDb, startDb, stopDb } from "../engramind/helpers"

const access = vi.hoisted(() => ({ effective: new Set<string>() }))
vi.mock("@/lib/db", async (importOriginal) => (await import("../engramind/helpers")).libDbMock(importOriginal))
vi.mock("@/features/perfix/server/access", () => ({ requestAccess: vi.fn(async () => ({ userId: "u1", effective: access.effective })) }))

import { integrations } from "@/lib/integrations/runtime"
// O catch-all público (o export da rota), que é o que liga a correção em produção.
import { GET as routeGET, POST as routePOST } from "@/app/api/ai/[...path]/route"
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

const GET = routeGET
const POST = routePOST
type Handler = typeof GET
/**
 * Como o Next chama o catch-all: a URL vem como o cliente mandou (`rawPath`, talvez com segmentos codificados) e os
 * parâmetros já decodificados.
 */
const callRaw = (handler: Handler, method: "GET" | "POST", rawPath: string, body?: unknown) =>
    handler(
        new Request(`http://dndicas.test/api/ai/${rawPath}`, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) }),
        { params: Promise.resolve({ path: rawPath.split("/").map(decodeURIComponent) }) },
    )
const call = (handler: Handler, method: "GET" | "POST", path: string[], body?: unknown) => callRaw(handler, method, path.join("/"), body)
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

    it("caminho codificado: o dono é o provedor que o roteador resolve, nunca o hub", async () => {
        as("integrations.access", "integrations.ai.view", "integrations.ai.edit")
        for (const raw of ["providers/gemini/%6Beys", "%70roviders/gemini/keys", "providers/%67emini/keys", "providers/gemini/keys%2F"]) {
            expect([403, 404], raw).toContain((await callRaw(POST, "POST", raw, { name: "x", secret: "AIza-x" })).status)
        }
        const { Integration } = await import("@/lib/db/models/Integration")
        expect((await Integration.collection.findOne({ integrationId: "ai_gemini" }))?.apiKeys ?? []).toEqual([])

        as("integrations.access", "integrations.ai_gemini.view", "integrations.ai_gemini.edit")
        expect((await callRaw(GET, "GET", "providers/%67emini/%6Beys")).status).toBe(200)
    })

    it("módulos duplicados pelo bundler: o administrador abre o chaveiro mesmo com o runtime configurado por outra cópia", async () => {
        // Em produção, cada rota (e o instrumentation) carrega a própria cópia de `runtime.ts`/`authorize.ts`; o runtime da
        // biblioteca vive em `globalThis` e fica com o `authorize` da última cópia carregada, não a do catch-all `/api/ai`.
        vi.resetModules()
        await import("@/lib/integrations/runtime")
        as("*")
        for (const provider of ["openai", "gemini", "anthropic"]) {
            expect((await call(GET, "GET", ["providers", provider, "keys"])).status, provider).toBe(200)
        }
    })

    it("provedor inválido no chaveiro responde 404 sem recorrer à permissão do hub", async () => {
        as("integrations.access", "integrations.ai.view", "integrations.ai.edit")
        expect((await call(GET, "GET", ["providers", "nao-existe", "keys"])).status).toBe(404)
    })

    it("chamada direta ao roteador (sem o catch-all) numa rota do chaveiro é recusada", async () => {
        as("integrations.access", "integrations.ai.view", "integrations.ai.edit")
        const direct = integrations.nextHandlers("ai")
        const response = await direct.POST(new Request("http://dndicas.test/api/ai/providers/gemini/%6Beys", { method: "POST", body: JSON.stringify({ name: "x", secret: "y" }), headers: { "content-type": "application/json" } }), {
            params: Promise.resolve({ path: ["providers", "gemini", "keys"] }),
        })
        expect(response.status).toBe(403)
    })
})
