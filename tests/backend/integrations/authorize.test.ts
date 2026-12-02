import { beforeEach, describe, expect, it, vi } from "vitest"
import { DomainError } from "@/lib/api/route"

const access = vi.hoisted(() => ({ value: null as null | { userId: string; effective: Set<string> }, error: null as unknown }))
vi.mock("@/features/perfix/server/access", () => ({
    requestAccess: vi.fn(async () => {
        if (access.error) throw access.error
        return access.value
    }),
}))

import { getIntegrationDef } from "@/lib/integrations/catalog"
import { authorizeIntegrationRequest, integrationPermissions, permissionFor } from "@/lib/integrations/authorize"

const request = new Request("http://dndicas.test/api/integrations")
const def = (id: Parameters<typeof getIntegrationDef>[0]) => getIntegrationDef(id) as never
const as = (...keys: string[]) => {
    access.value = { userId: "u1", effective: new Set(keys) }
}

describe("autorização da central de integrações pelo Perfix (DND-79)", () => {
    beforeEach(() => {
        access.value = null
        access.error = null
    })

    it("sem sessão responde 401", async () => {
        const result = await authorizeIntegrationRequest(request, "view", def("pusher"))
        expect(result).toBeInstanceOf(Response)
        expect((result as Response).status).toBe(401)
    })

    it("sessão expirada (401 do Perfix) vira 401, não 500", async () => {
        access.error = new DomainError(401, "Sessão expirada", "UNAUTHORIZED")
        expect(((await authorizeIntegrationRequest(request, "view", null)) as Response).status).toBe(401)
    })

    it("a lista exige integrations.access", async () => {
        as("maddox.play")
        expect(((await authorizeIntegrationRequest(request, "view", null)) as Response).status).toBe(403)
        as("integrations.access")
        expect(await authorizeIntegrationRequest(request, "view", null)).toEqual({ id: "u1" })
    })

    it("sem ver a integração, o detalhe responde 404; vendo e sem editar, 403", async () => {
        as("integrations.access")
        expect(((await authorizeIntegrationRequest(request, "view", def("smtp"))) as Response).status).toBe(404)
        as("integrations.access", "integrations.smtp.view")
        expect(await authorizeIntegrationRequest(request, "view", def("smtp"))).toEqual({ id: "u1" })
        expect(((await authorizeIntegrationRequest(request, "edit", def("smtp"))) as Response).status).toBe(403)
    })

    it("revelar um segredo exige editar; rodar uma rotina exige admin.access", () => {
        expect(permissionFor("reveal", def("smtp"))).toBe("integrations.smtp.edit")
        expect(permissionFor("test", def("smtp"))).toBe("integrations.smtp.test")
        expect(permissionFor("logs", def("smtp"))).toBe("integrations.smtp.logs")
        expect(permissionFor("run", def("crons"))).toBe("admin.access")
    })

    it("as chaves integrations.ai.* valem para os hubs, os provedores novos, os customizados e as fontes de custo", async () => {
        as("integrations.ai.view", "integrations.ai.edit")
        // Provedores antigos mantêm as chaves próprias: a área de IA não os abre.
        expect(((await authorizeIntegrationRequest(request, "edit", def("ai_gemini"))) as Response).status).toBe(404)
        for (const id of ["ai_providers", "ai", "ai_command_code", "fx_ptax"] as const) {
            expect(await authorizeIntegrationRequest(request, "edit", def(id))).toEqual({ id: "u1" })
        }
        const custom = { id: "ai_custom_meu", parent: "ai_providers" } as never
        expect(permissionFor("view", custom)).toBe("integrations.ai.view")
        expect(((await authorizeIntegrationRequest(request, "view", def("auth"))) as Response).status).toBe(404)
    })

    it("o curinga * pode tudo; capabilities seguem as permissões", async () => {
        as("*")
        expect(await authorizeIntegrationRequest(request, "run", def("crons"))).toEqual({ id: "u1" })
        as("integrations.pusher.view")
        const check = await integrationPermissions()
        expect(check("view", def("pusher"))).toBe(true)
        expect(check("edit", def("pusher"))).toBe(false)
        expect(check("view", def("smtp"))).toBe(false)
    })
})
