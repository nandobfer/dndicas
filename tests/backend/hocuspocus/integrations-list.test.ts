import { afterEach, expect, it, vi } from "vitest"
import { memoryPersistence } from "@nandobfer/integracoes/testing"
import { GET } from "@/app/api/integrations/[[...path]]/route"
import { environment } from "@/features/hocuspocus/server/environment"

vi.mock("@/features/perfix/server/access", () => ({
    requestAccess: async () => ({ userId: "admin", effective: new Set(["*"]) }),
}))
vi.mock("@/lib/db", async (original) => ({ ...(await original<object>()), dbConnect: async () => {} }))
vi.mock("@nandobfer/integracoes/mongoose", () => ({ mongoosePersistence: () => store }))

const store = memoryPersistence()
const list = async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("NEXT_PHASE", "phase-production-build") // Dispensa provedores dinâmicos externos ao teste.
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dndicas.com.br")
    store.state.statuses.set("smtp", { integrationId: "smtp", message: "Resultado SMTP" })
    store.state.statuses.set("hocuspocus", { integrationId: "hocuspocus", message: "Resultado de produção" })
    const response = await GET(new Request("https://dndicas.com.br/api/integrations"), { params: Promise.resolve({ path: [] }) })
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data).toContainEqual(expect.objectContaining({ id: "smtp", health: expect.objectContaining({ message: "Resultado SMTP" }) }))
    return data
}

afterEach(() => vi.unstubAllEnvs())

it("GET /api/integrations preserva a lista sem revelar dados do Hocuspocus quando falta o projeto Compose", async () => {
    vi.stubEnv("COMPOSE_PROJECT_NAME", "")
    vi.stubEnv("OPEX_PREVIEW", "")
    vi.stubEnv("OPEX_PREVIEW_URL", "")
    expect(await list()).toContainEqual(expect.objectContaining({ id: "hocuspocus", configured: false, health: { status: "unknown" } }))
})

it("GET /api/integrations traz o status correto do Hocuspocus em produção e na prévia", async () => {
    vi.stubEnv("COMPOSE_PROJECT_NAME", "dndicas")
    vi.stubEnv("OPEX_PREVIEW", "")
    vi.stubEnv("OPEX_PREVIEW_URL", "")
    expect(await list()).toContainEqual(expect.objectContaining({ id: "hocuspocus", health: expect.objectContaining({ message: "Resultado de produção" }) }))

    vi.stubEnv("COMPOSE_PROJECT_NAME", "previa")
    vi.stubEnv("OPEX_PREVIEW", "1")
    vi.stubEnv("OPEX_PREVIEW_URL", "https://previa.example.org")
    const integrationId = environment().storage
    store.state.statuses.set(integrationId, { integrationId, message: "Resultado da prévia" })
    expect(await list()).toContainEqual(expect.objectContaining({ id: "hocuspocus", health: expect.objectContaining({ message: "Resultado da prévia" }) }))
})
