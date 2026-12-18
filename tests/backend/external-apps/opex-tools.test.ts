import { describe, expect, it } from "vitest"
import { OPEX_TOOLS } from "@/features/opex-agent/server/tools/registry"

/**
 * DND-82 (D7): cadastrar app externo, regenerar e revelar a credencial criam ou expõem acesso ao login do
 * Dungeons & Dicas. Nenhuma dessas operações entra no catálogo do Agente Opex, nem com nome parecido.
 */
describe("Agente Opex não opera os apps externos", () => {
    const names = OPEX_TOOLS.map((tool) => tool.name)

    it("nenhuma ferramenta cria, edita, regenera ou revela apps externos e credenciais", () => {
        for (const forbidden of ["create_external_app", "update_external_app", "regenerate_external_app_secret", "reveal_external_app_secret", "list_external_apps", "create_app_client", "issue_app_credential"]) {
            expect(names).not.toContain(forbidden)
        }
        const lookalike = /external_?app|apps_externos|app_?client|client_?secret|app_?credential|app_?secret/i
        expect(names.filter((name) => lookalike.test(name))).toEqual([])
    })

    it("nenhuma descrição de ferramenta oferece os apps externos", () => {
        const offending = OPEX_TOOLS.filter((tool) => /apps? externos?|apps_externos|external-apps/i.test(`${tool.name} ${"description" in tool ? String(tool.description) : ""}`))
        expect(offending.map((tool) => tool.name)).toEqual([])
    })
})
