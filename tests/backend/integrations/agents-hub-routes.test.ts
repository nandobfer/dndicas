import { describe, expect, it, vi } from "vitest"

// Sem sessão: rota encontrada responde 401 (autorização); rota inexistente responde 404 antes de autorizar.
vi.mock("@/features/perfix/server/access", () => ({ requestAccess: vi.fn(async () => null) }))
vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<object>()), dbConnect: vi.fn().mockResolvedValue(undefined) }))

import { APP_SERVER_ADAPTERS } from "@/features/integrations/registry/server"
import { integrations } from "@/lib/integrations/runtime"

/**
 * Hub "Agentes" (DND-79): a aba do Redator de termos lê e grava em `/api/integrations/termos-agentes/redator`, rotas
 * que o app pendura no hub (`aiServerAdapters({ hub: { routes: termosAiSettingsRoutes() } })`).
 */
const { GET, PUT } = integrations.nextHandlers("integrations")
const call = (handler: typeof GET, method: string, path: string[]) =>
    handler(new Request(`http://dndicas.test/api/integrations/${path.join("/")}`, { method, ...(method === "PUT" ? { body: "{}", headers: { "content-type": "application/json" } } : {}) }), {
        params: Promise.resolve({ path }),
    })

describe("rotas do Redator de termos no hub Agentes", () => {
    it("o hub \"ai\" registra GET e PUT de termos-agentes/redator", () => {
        const hub = APP_SERVER_ADAPTERS.find((adapter) => adapter.id === "ai")
        const routes = (hub?.routes ?? []).filter((route) => route.path === "termos-agentes/redator").map((route) => route.method)
        expect(routes).toEqual(expect.arrayContaining(["GET", "PUT"]))
    })

    it("a central despacha GET e PUT para a rota (401 sem sessão, nunca 404)", async () => {
        expect((await call(GET, "GET", ["termos-agentes", "redator"])).status).toBe(401)
        expect((await call(PUT, "PUT", ["termos-agentes", "redator"])).status).toBe(401)
        expect((await call(GET, "GET", ["termos-agentes", "inexistente"])).status).toBe(404)
    })
})
