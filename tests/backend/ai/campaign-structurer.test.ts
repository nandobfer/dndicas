import { describe, expect, it, vi } from "vitest"
import { makeJsonRequest, makeRequest } from "../helpers/http"
import { importFresh } from "../helpers/module"
import { defaults, campaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { OPENCODE_REFUSAL } from "@/features/ai/material-reader"
import { aiConsumptionOriginLabel } from "@/features/ai/origins"

const url = "http://localhost/api/ai/features/campaign-structurer"
const valid = { ...defaults, structurer: { ...defaults.structurer, enabled: true, provider: "openai" as const, model: "gpt-5" } }

describe("configuração do Estruturador de campanhas", () => {
    const issues = (input: unknown) => (campaignStructurerSettings.safeParse(input).error?.issues ?? []).map((i) => i.message)

    it("nasce desligado", () => {
        expect(campaignStructurerSettings.safeParse(defaults).success).toBe(true)
        expect(defaults.structurer.enabled).toBe(false)
    })

    it("ligado exige provedor e modelo, recusa o OpenCode e respeita os limites", () => {
        expect(issues(valid)).toEqual([])
        expect(issues({ ...valid, structurer: { ...valid.structurer, model: null } })).toContain("Selecione o modelo")
        expect(issues({ ...valid, structurer: { ...valid.structurer, provider: "opencode", agent: "build" } })).toContain(OPENCODE_REFUSAL)
        expect(issues({ ...valid, attempts: 0 })).toContain("Mínimo 1")
        expect(issues({ ...valid, timeoutSeconds: 901 })).toContain("Máximo 900")
    })

    it("tem rótulo próprio no consumo", () => {
        expect(aiConsumptionOriginLabel("campaign-structure")).toBe("Estruturador de campanhas")
        expect(aiConsumptionOriginLabel("campaign-entity-linking")).toBe("Estruturador de campanhas — Identificar e vincular")
    })
})

describe("rota do Estruturador de campanhas", () => {
    function mock(result: "admin" | "user") {
        const permissions: string[] = []
        vi.doMock("@/features/auth/server/actor", () => ({
            requireAdminActor: vi.fn(async (permission: string) => {
                permissions.push(permission)
                const { DomainError } = await import("@/lib/api/route")
                if (result === "user") throw new DomainError(403, "Acesso restrito a administradores.", "FORBIDDEN")
                return { id: "admin-1", name: "Ana", role: "admin" }
            }),
        }))
        const service = { campaignStructurerDto: vi.fn(async () => ({ settings: defaults })), saveCampaignStructurer: vi.fn(async () => ({ settings: valid })) }
        vi.doMock("@/features/ai/server/campaign-structurer", () => service)
        return { permissions, service }
    }
    const load = () => importFresh<typeof import("@/app/api/ai/features/campaign-structurer/route")>("@/app/api/ai/features/campaign-structurer/route")
    const ctx = { params: Promise.resolve({}) } as never
    const put = (body: unknown) => makeJsonRequest(url, { method: "PUT", body: JSON.stringify(body) })

    it("leitura exige integrations.ai.view e gravação integrations.ai.edit com corpo validado", async () => {
        const { permissions, service } = mock("admin")
        const route = await load()
        expect((await route.GET(makeRequest(url), ctx)).status).toBe(200)
        expect((await route.PUT(put(valid), ctx)).status).toBe(200)
        expect(permissions).toEqual(["integrations.ai.view", "integrations.ai.edit"])
        expect(service.saveCampaignStructurer).toHaveBeenCalledWith(valid, "admin-1")
        expect((await route.PUT(put({ ...valid, concurrency: 9 }), ctx)).status).toBe(400)
    })

    it("quem não administra recebe 403", async () => {
        const { service } = mock("user")
        const route = await load()
        expect((await route.GET(makeRequest(url), ctx)).status).toBe(403)
        expect(service.campaignStructurerDto).not.toHaveBeenCalled()
    })
})
