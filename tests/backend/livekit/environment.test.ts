import { expect, it, vi } from "vitest"
import { deployment } from "@/lib/integrations/deployment"
import { validateEndpoints } from "@/features/livekit/server/config"
import { getIntegrationDef } from "@/lib/integrations/catalog"
import { canOnIntegration } from "@/lib/integrations/authorize"
import { extendPersistence } from "@nandobfer/integracoes/server"
import { scopedService } from "@/lib/integrations/scoped"

const preview = (project: string) => ({
    NODE_ENV: "production",
    COMPOSE_PROJECT_NAME: project,
    OPEX_PREVIEW: "1",
    OPEX_PREVIEW_URL: `https://${project}.example.org`,
})
const fields = { namespace: "dndicaspreview", internalUrl: "http://livekit:7880", publicUrl: "wss://livekit.nandoburgos.dev" }
it("isola configurações e recusa identidade inconsistente", async () => {
    const ids = [
        preview("a"),
        preview("b"),
        { NODE_ENV: "development" },
        { NODE_ENV: "production", COMPOSE_PROJECT_NAME: "dndicas", NEXT_PUBLIC_APP_URL: "https://dndicas.com.br" },
    ].map((env) => deployment("livekit", env).storage)
    expect(new Set(ids).size).toBe(4)
    const base = extendPersistence({
        configs: {
            list: async () => ids.map((integrationId) => ({ integrationId, publicValues: { id: integrationId }, secretValues: {} })),
        },
    })
    const scoped = scopedService(async () => base, "livekit", validateEndpoints, vi.fn())
    try {
        for (const [k, v] of Object.entries(preview("b"))) vi.stubEnv(k, v)
        expect(await scoped.configs.list()).toEqual([{ integrationId: "livekit", publicValues: { id: ids[1] }, secretValues: {} }])
        vi.stubEnv("COMPOSE_PROJECT_NAME", "dndicas")
        expect(await scoped.configs.list()).toEqual([])
        await expect(scoped.configs.exists("livekit")).rejects.toThrow()
    } finally {
        vi.unstubAllEnvs()
    }
})
it("restringe destinos, cofre e permissões", () => {
    const env = deployment("livekit", preview("a"))
    expect(validateEndpoints(fields, env).prefix).toMatch(/^dndicaspreview:/)
    for (const change of [
        { namespace: "dndicas" },
        { internalUrl: "http://127.0.0.1:3012" },
        { publicUrl: "wss://outro" },
        { internalUrl: "http://livekit:7880@outro" },
    ])
        expect(() => validateEndpoints({ ...fields, ...change }, env)).toThrow()
    const def = getIntegrationDef("livekit")
    expect(def.secretFields.map((f) => f.key)).toEqual(["apiKey", "apiSecret"])
    expect(canOnIntegration(new Set(["*"]), "reveal", def)).toBe(false)
    for (const a of ["view", "edit", "logs", "test", "explore"] as const) {
        expect(canOnIntegration(new Set(["campaigns.play"]), a, def)).toBe(false)
        expect(canOnIntegration(new Set([`integrations.livekit.${a}`]), a, def)).toBe(true)
    }
})
