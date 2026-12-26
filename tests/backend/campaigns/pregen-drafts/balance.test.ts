import { describe, expect, it } from "vitest"
import { attackStats, averageDamage, balanceOf, diceText, type PregenBalanceRow } from "@/features/campaigns/pregens/balance"
import { combatGaps } from "@/features/campaigns/pregens/combat-ready"
import { spellRollPurpose } from "@/features/character-sheets/utils/sheet-rules"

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
    it("lê o dado que o editor grava sem texto", () => {
        const dice = '<span data-type="dice-value" data-qty="1" data-faces="8" data-bonus="3"></span> cortante'
        expect(diceText(dice)).toBe("1d8+3 cortante")
        expect(averageDamage(dice)).toBe(7.5)
    })
    it("arma em uso precisa de ataque e dano; salvaguarda vale sem bônus", () => {
        const sword = { name: "Espada", equipped: true, catalogItemType: "arma", catalogItemId: "e" }
        const hit = { name: "Espada", attackBonus: "+5", damageType: "1d8+3" }
        expect(combatGaps([sword], [hit])).toEqual([])
        for (const broken of [{ ...hit, attackBonus: "" }, { ...hit, damageType: "cortante" }]) expect(combatGaps([sword], [broken])).toHaveLength(1)
        expect(combatGaps([], [])).toHaveLength(1)
        expect(combatGaps([{ ...sword, equipped: false }], [{ name: "Bola de Fogo", attackBonus: "", damageType: "8d6 fogo" }])).toEqual([])
    })
    it("lê no texto da magia para que serve o dado", () => {
        const purpose = (quantidade: number, tipo: string, description: string) => spellRollPurpose({ description, baseDice: { quantidade, tipo } })
        expect(purpose(2, "d4", "O alvo <b>recupera</b> 2d4 + seu modificador em pontos de vida.")).toBe("heal")
        expect(purpose(8, "d6", "Salvaguarda de Destreza. Se falhar, sofre 8d6 de dano Ígneo.")).toBe("damage")
        // Fere e cura quem conjura: continua sendo ataque.
        expect(purpose(3, "d6", "O alvo sofre 3d6 de dano Necrótico, e você recupera pontos de vida iguais à metade.")).toBe("damage")
        expect(purpose(2, "d8", "O alvo sofre 2d8 de dano Radiante extra do ataque.")).toBe("extra")
        expect(purpose(6, "d6", "Se o lugar estiver ocupado, você sofre 6d6 de dano de Força.")).toBe("self")
        expect(purpose(1, "d4", "O alvo soma 1d4 à salvaguarda.")).toBeNull()
        expect(spellRollPurpose({ description: "Causa dano." })).toBeNull()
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
