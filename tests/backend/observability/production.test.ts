import { beforeEach, expect, it, vi } from "vitest"
import { getAnalyticsConfig } from "@/lib/integrations/analytics"
import { isProductionDeployment } from "@/lib/integrations/deployment"

const config = vi.hoisted(() => vi.fn())
vi.mock("@/lib/integrations/config", () => ({ getIntegrationConfig: config }))
const site = { scriptUrl: "https://analytics.nandoburgos.dev/script.js", websiteId: "6914445b-f309-4d5a-85b3-ef9c5fc30866" }

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("COMPOSE_PROJECT_NAME", "dndicas")
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dndicas.com.br")
    vi.stubEnv("OPEX_PREVIEW", "")
    vi.stubEnv("OPEX_PREVIEW_URL", "")
})

it("reutiliza a configuração da central e respeita a desativação", async () => {
    expect(isProductionDeployment()).toBe(true)
    config.mockResolvedValueOnce({ ...site, active: true }).mockResolvedValueOnce({ ...site, active: false })
    await expect(getAnalyticsConfig()).resolves.toEqual(site)
    expect(config).toHaveBeenCalledWith("analytics_umami")
    await expect(getAnalyticsConfig()).resolves.toBeNull()
})

it("consulta a URL do processo em cada leitura da configuração", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined)
    await expect(getAnalyticsConfig()).resolves.toBeNull()
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dndicas.com.br")
    config.mockResolvedValueOnce({ ...site, active: true })
    await expect(getAnalyticsConfig()).resolves.toEqual(site)
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://preview.example.org")
    await expect(getAnalyticsConfig()).resolves.toBeNull()
    expect(config).toHaveBeenCalledOnce()
})

it.each([
    { NODE_ENV: "development" },
    { COMPOSE_PROJECT_NAME: "outra" },
    { NEXT_PUBLIC_APP_URL: "https://dndicas.com.br.example.org" },
    { OPEX_PREVIEW: "1" },
    { OPEX_PREVIEW: "1", OPEX_PREVIEW_URL: "https://preview.example.org", COMPOSE_PROJECT_NAME: "previa" },
])("desliga a telemetria em ambiente não confirmado: %o", async (env) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
    expect(isProductionDeployment()).toBe(false)
    await expect(getAnalyticsConfig()).resolves.toBeNull()
    expect(config).not.toHaveBeenCalled()
})
