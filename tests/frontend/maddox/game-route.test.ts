import { describe, expect, it } from "vitest"
import { isMaddoxGamePath } from "@/features/maddox/game-route"

describe("isMaddoxGamePath", () => {
    it.each(["/campanhas-maddox/abc123/mesa", "/campanhas-maddox/abc123/mesa/"])("reconhece a mesa em %s", (path) => {
        expect(isMaddoxGamePath(path)).toBe(true)
    })

    it.each([
        "/campanhas/abc123/mesa",
        "/campanhas-maddox",
        "/campanhas-maddox/abc123",
        "/campanhas-maddox/abc123/diario",
        "/campanhas-maddox/abc123/entrevista/personagem",
        "/campanhas-maddox/convite/tok",
        "/campanhas-maddox/abc/mesa/extra",
        "/x/campanhas-maddox/abc/mesa",
        "",
    ])("não trata %s como mesa", (path) => {
        expect(isMaddoxGamePath(path)).toBe(false)
    })

    it("sem caminho não é mesa", () => {
        expect(isMaddoxGamePath(null)).toBe(false)
        expect(isMaddoxGamePath(undefined)).toBe(false)
    })
})
