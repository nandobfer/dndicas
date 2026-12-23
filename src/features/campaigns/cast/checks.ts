import type { z } from "zod"
import type { createMonsterSchema } from "@/features/monsters/api/validation"
import type { MonsterChallengeRating } from "@/features/monsters/types/monsters.types"
import { getAttributeModifier, getMonsterHitPointAverage, getMonsterProficiencyBonus } from "@/features/monsters/utils/monster-calculations"
import { CAST_LIMITS } from "./constants"

type Block = z.infer<typeof createMonsterSchema>

/** Contas que não fecham na ficha escrita. São avisos para o mestre conferir, nunca um erro. Módulo puro. */
export function sheetWarnings(block: Block): string[] {
    const out: string[] = []
    const { hitPointsFormula: formula, attributes, challengeRating } = block
    const average = getMonsterHitPointAverage(formula)
    const written = /^\s*(\d+)\s*\(/.exec(formula)?.[1]
    if (average === null && !/^\s*\d+\s*$/.test(formula)) out.push("A fórmula de PV não dá para calcular. Confira a vida.")
    else if (average !== null && written && Math.abs(Number(written) - Math.floor(average)) > 1) out.push(`O PV escrito (${written}) não bate com a média da fórmula (${Math.floor(average)}).`)
    const dice = /(\d+)\s*d\s*\d+(?:\s*([+-])\s*(\d+))?/i.exec(formula)
    if (dice) {
        const bonus = dice[3] ? Number(dice[3]) * (dice[2] === "-" ? -1 : 1) : 0
        const expected = Number(dice[1]) * getAttributeModifier(attributes.constitution)
        if (bonus !== expected) out.push(`O bônus de PV (${bonus}) não é o da Constituição (${expected}).`)
    }
    const proficiency = getMonsterProficiencyBonus(challengeRating as MonsterChallengeRating, block.proficiencyBonusOverride)
    const usual = new Set(Object.values(attributes).flatMap((value) => [getAttributeModifier(value), getAttributeModifier(value) + proficiency]))
    for (const row of [...block.actions, ...block.bonusActions, ...block.reactions, ...block.legendaryActions])
        if (row.attackRoll !== undefined && !usual.has(row.attackRoll)) out.push(`O ataque de “${row.label}” (${row.attackRoll >= 0 ? "+" : ""}${row.attackRoll}) não combina com os atributos e o nível de desafio.`)
    return out.slice(0, CAST_LIMITS.warnings)
}
