import { describe, expect, it } from "vitest"
import { attackStats, averageDamage, balanceOf, type PregenBalanceRow } from "@/features/campaigns/pregens/balance"

const row = (name: string, over: Partial<PregenBalanceRow["stats"]> = {}, role: PregenBalanceRow["role"] = null): PregenBalanceRow => ({
    id: name,
    name,
    role,
    stats: { level: 3, hp: 25, armor: 15, attack: 5, damage: 7.5, skills: ["Percepção", "Investigação", "Persuasão", "Furtividade"], ...over },
})
const notes = (...rows: PregenBalanceRow[]) => balanceOf(rows)!.notes.join("\n")

describe("equilíbrio do grupo", () => {
    it("lê o dano e o bônus que estão na ficha", () => {
        expect(averageDamage("2d6 + 3 cortante")).toBe(10)
        expect(averageDamage("1d8 − 1")).toBe(3.5)
        expect(averageDamage("especial")).toBeNull()
        expect(attackStats([{ attackBonus: "+5", damageType: "1d8+3" }, { attackBonus: "", damageType: "8d6 fogo" }])).toEqual({ attack: 5, damage: 28 })
        expect(attackStats([])).toEqual({ attack: null, damage: null })
    })
    it("só compara a partir de dois personagens e se cala quando nada chama atenção", () => {
        expect(balanceOf([row("Brann")])).toBeNull()
        expect(notes(row("Brann"), row("Lia"))).toBe("")
    })
    it("avisa níveis diferentes e função que falta, sem chutar quando a função de alguém é desconhecida", () => {
        expect(notes(row("Brann", { level: 1 }), row("Lia"))).toContain("Os níveis são diferentes: Brann (1), Lia (3).")
        const group = [row("Brann", {}, "striker"), row("Lia", {}, "controller"), row("Teo", {}, "striker")]
        expect(notes(...group)).toContain("Ninguém tem a função de")
        expect(notes(...group.slice(0, 2), row("Teo"))).not.toContain("Ninguém tem a função de")
    })
})
