import { describe, expect, it } from "vitest"
import { maddoxEndUser } from "@/features/maddox/server/ai-end-user"

/** DND-80 (D1): quem enviou nas gerações em resposta a uma pessoa; o dono da campanha nas coletivas e no Personagem Opex. */
describe("maddoxEndUser", () => {
    const campaign = { ownerId: "6a00000000000000000000aa" }

    it("jogador que enviou a mensagem: o id dele", () => {
        expect(maddoxEndUser(campaign, "6a00000000000000000000bb")).toBe("6a00000000000000000000bb")
    })

    it("geração coletiva (sem ator): o dono da campanha", () => {
        expect(maddoxEndUser(campaign)).toBe("6a00000000000000000000aa")
        expect(maddoxEndUser(campaign, null)).toBe("6a00000000000000000000aa")
    })

    it("Personagem Opex (opex:<memberId>): o dono da campanha, nunca um id próprio", () => {
        expect(maddoxEndUser(campaign, "opex:6a00000000000000000000cc")).toBe("6a00000000000000000000aa")
    })

    it("sem campanha nem ator: null (gancho de sistema)", () => {
        expect(maddoxEndUser(null)).toBeNull()
    })
})
