import { describe, expect, it } from "vitest"
import { AI_SYSTEM_END_USER, aiEndUser, aiEndUserOf } from "@/lib/ai/end-user"
import { appIaServerHooks } from "@/lib/integrations/ia-hooks"

/** DND-80: ponto único do id cru do usuário final (a biblioteca aplica o SHA-256). */
describe("aiEndUser", () => {
    it("usuário do app: o id sem espaços e em minúsculas (o mesmo usuário gera sempre o mesmo valor)", () => {
        expect(aiEndUser({ kind: "user", userId: " 6A00000000000000000000AA " })).toBe("6a00000000000000000000aa")
        expect(aiEndUserOf("6a00000000000000000000aa")).toBe(aiEndUserOf(" 6A00000000000000000000AA"))
    })

    it("usuários diferentes geram valores diferentes", () => {
        expect(aiEndUserOf("6a00000000000000000000aa")).not.toBe(aiEndUserOf("6a00000000000000000000bb"))
    })

    it("visitante anônimo: prefixo anon: e a caixa preservada (o id do cookie diferencia caixa)", () => {
        expect(aiEndUser({ kind: "anonymous", anonymousId: " AbC " })).toBe("anon:AbC")
        expect(aiEndUser({ kind: "anonymous", anonymousId: "abc" })).not.toBe(aiEndUser({ kind: "anonymous", anonymousId: "ABC" }))
    })

    it("sem usuário real: vazio, ator de sistema e ids sintéticos do Personagem Opex viram null (cai no gancho de sistema)", () => {
        expect(aiEndUser(null)).toBeNull()
        expect(aiEndUserOf(undefined)).toBeNull()
        expect(aiEndUserOf("  ")).toBeNull()
        expect(aiEndUserOf("system")).toBeNull()
        expect(aiEndUserOf("opex:6a00000000000000000000cc")).toBeNull()
        expect(aiEndUser({ kind: "anonymous", anonymousId: "" })).toBeNull()
    })

    it("o gancho do app devolve o id fixo de sistema para as gerações sem endUser", async () => {
        expect(await appIaServerHooks.endUserId!({ providerId: "custom-kado", origin: "engramind-migration" })).toBe(AI_SYSTEM_END_USER)
        expect(typeof appIaServerHooks.customProviderUsages).toBe("function")
    })
})
