import { expect, it, vi } from "vitest"
import { environment, settings } from "@/features/hocuspocus/server/environment"
import { scopedPersistence } from "@/features/hocuspocus/server/persistence"
import { extendPersistence } from "@nandobfer/integracoes/server"
import { getIntegrationDef } from "@/lib/integrations/catalog"
import { canOnIntegration } from "@/lib/integrations/authorize"

const preview = (id: string) => ({
    NODE_ENV: "production",
    OPEX_PREVIEW: "1",
    OPEX_PREVIEW_URL: `https://${id}.example.org`,
    COMPOSE_PROJECT_NAME: id,
})
it("separa duas prévias, desenvolvimento e produção, mesmo com cópia do banco", async () => {
    const prod = { NODE_ENV: "production", COMPOSE_PROJECT_NAME: "dndicas", NEXT_PUBLIC_APP_URL: "https://dndicas.com.br" }
    const ids = [preview("one"), preview("two"), { NODE_ENV: "development" }, prod].map((e) => environment(e).storage)
    expect(() => environment({ ...prod, OPEX_PREVIEW: "1" })).toThrow()
    expect(() => environment({ ...prod, NEXT_PUBLIC_APP_URL: "https://preview.example.org" })).toThrow()
    expect(() => environment({ ...prod, COMPOSE_PROJECT_NAME: "" })).toThrow()
    expect(new Set(ids).size).toBe(4)
    expect(() => environment({ ...preview("one"), OPEX_PREVIEW: "" })).toThrow()
    const base = extendPersistence({
        configs: {
            list: async () => ids.map((integrationId) => ({ integrationId, publicValues: { test: integrationId }, secretValues: {} })),
        },
    })
    try {
        for (const [k, v] of Object.entries(preview("two"))) vi.stubEnv(k, v)
        const configs = scopedPersistence(async () => base).configs
        expect(await configs.list()).toEqual([{ integrationId: "hocuspocus", publicValues: { test: ids[1] }, secretValues: {} }])
        vi.stubEnv("OPEX_PREVIEW", "")
        vi.stubEnv("OPEX_PREVIEW_URL", "")
        vi.stubEnv("NEXT_PUBLIC_APP_URL", prod.NEXT_PUBLIC_APP_URL)
        expect(await configs.list()).toEqual([])
        await expect(configs.exists("hocuspocus")).rejects.toThrow("Identidade")
    } finally {
        vi.unstubAllEnvs()
    }
})
it("aceita o subdomínio público hocuspocus e recusa o nome Docker e loopback em produção", () => {
    const env = environment({ NODE_ENV: "production", COMPOSE_PROJECT_NAME: "dndicas", NEXT_PUBLIC_APP_URL: "https://dndicas.com.br" })
    const fields = { namespace: "dndicas", internalUrl: "http://hocuspocus:1234", publicUrl: "wss://hocuspocus.example.org/ws" }
    expect(settings(fields, env).url).toBe(fields.publicUrl)
    for (const host of ["hocuspocus", "hocuspocus.", "hocuspocus:1234", "localhost", "127.0.0.1", "[::1]"])
        expect(() => settings({ ...fields, publicUrl: `wss://${host}/ws` }, env)).toThrow()
})
it("restringe destinos e namespace do controlador e protege cada capacidade", () => {
    const env = environment(preview("one")),
        fields = { namespace: "dndicaspreview", internalUrl: "http://hocuspocus:1234", publicUrl: "wss://mesa.example.org/ws" }
    expect(settings(fields, env).url).toBe(fields.publicUrl)
    for (const patch of [
        { namespace: "dndicas" },
        { internalUrl: "https://example.org" },
        { publicUrl: "ws://host/ws" },
        { publicUrl: "wss://user@host/ws" },
        { publicUrl: "wss://host/ws?token=x" },
    ])
        expect(() => settings({ ...fields, ...patch }, env)).toThrow()
    const def = getIntegrationDef("hocuspocus")
    expect(def.secretFields.map((x) => x.key)).toEqual(["serverKey"])
    for (const action of ["view", "edit", "logs", "explore", "test"] as const) {
        expect(canOnIntegration(new Set(["campaigns.play"]), action, def)).toBe(false)
        expect(canOnIntegration(new Set(["integrations.hocuspocus." + action]), action, def)).toBe(true)
    }
})
