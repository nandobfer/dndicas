import { parseDiceExpression } from "@/features/maddox/combat-rules"
import { getDamageColorByKey } from "@/lib/config/colors"
import { MAX_DICE } from "../dice/composition"
import {
    SKILL_ATTRIBUTE_MAP,
    getSkillBonus,
    getSavingThrowBonus,
    getAttributeModifier,
    getSpellAttackBonus,
    getProficiencyBonus,
    getInitiative,
    type CalcResult,
} from "@/features/character-sheets/utils/dnd-calculations"
import {
    getMonsterProficiencyBonus,
    getMonsterSavingThrowBonus,
    getMonsterSkillBonus,
} from "@/features/monsters/utils/monster-calculations"
import type { Monster } from "@/features/monsters/types/monsters.types"
import type { AttributeType, SkillName, CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import type { Linked } from "./schema"
import { intent, type Intent } from "../dice/schema"

export const abilities = {
    strength: "Força",
    dexterity: "Destreza",
    constitution: "Constituição",
    intelligence: "Inteligência",
    wisdom: "Sabedoria",
    charisma: "Carisma",
}
export function damage(text: string) {
    const raw = text
        .replace(/<span\b([^>]*)>[^<]*<\/span>/gi, (full, attrs: string) => {
            const data = Object.fromEntries(Array.from(attrs.matchAll(/\bdata-([\w-]+)=["']([^"']*)["']/gi), (m) => [m[1], m[2]]))
            if (data.type !== "dice-value") return full
            const bonus = data.bonus || "0"
            if (!/^\d+$/.test(data.qty) || !/^\d+$/.test(data.faces) || !/^[-+]?\d+$/.test(bonus)) return "?"
            return `${data.qty}d${data.faces}${Number(bonus) < 0 ? "" : "+"}${Number(bonus)}`
        })
        .replace(/<\/?(?:p|strong|em|span|b|i)\b[^>]*>/gi, " ")
        .replace(/&nbsp;/g, " ")
        .trim()
        .replace(/(?<=\d)\s+(?:de\s+)?(?:dano\s+)?(?:de\s+)?([\p{L}]+)\.?(?=\s*\+|$)/giu, (suffix, type: string) =>
            getDamageColorByKey(type) || type.toLowerCase() === "dano" ? "" : suffix,
        )
    if (/\d\s+\d/.test(raw)) return null
    const parsed = parseDiceExpression(raw)
    if (!parsed || parsed.terms.reduce((n, t) => n + t.quantity, 0) > MAX_DICE) return null
    if (!parsed.terms.length) return /^\d+(?:\s*\+\s*\d+)*$/.test(raw) && Number.isSafeInteger(parsed.modifier) ? parsed : null
    return Math.abs(parsed.modifier) <= 100 ? parsed : null
}
type Sheet = Pick<
    CharacterSheet,
    | AttributeType
    | "level"
    | "skills"
    | "savingThrows"
    | "proficiencyBonusOverride"
    | "initiativeOverride"
    | "initiativeProficiency"
    | "spellcastingAttribute"
    | "spellAttackBonusOverride"
>
type Source = { sheet: Sheet; attacks: { _id: unknown; attackBonus: string; damageType: string }[] } | { monster: Monster }
export function compose(input: Linked, source: Source) {
    const { operation, roll, mode, choice = "" } = input
    const s = "sheet" in source ? source.sheet : null,
        m = "monster" in source ? source.monster : null
    const stats = s ?? m!.attributes,
        prof = s
            ? getProficiencyBonus(s.level, s.proficiencyBonusOverride ?? null).value
            : getMonsterProficiencyBonus(m!.challengeRating, m!.proficiencyBonusOverride)
    function result(label: string, parts: Intent["modifierParts"], terms: Intent["terms"] = [{ quantity: 1, dice: "d20" }]) {
        return { label, formula: intent.parse({ operation, mode, terms, modifierParts: parts.filter((p) => p.value !== 0) }) }
    }
    function check(label: string, value: CalcResult | number, part = "Bônus") {
        const pieces =
            typeof value === "number"
                ? [{ label: part, value }]
                : (value.parts?.map((p) => ({ label: p.label, value: Number(p.value) })) ?? [])
        if (typeof value !== "number" && pieces.reduce((n, p) => n + p.value, 0) !== value.value)
            return result(label, [{ label: part, value: value.value }])
        return result(label, pieces)
    }
    const attr = choice as AttributeType,
        skill = choice as SkillName
    if (roll === "initiative")
        return check(
            "Iniciativa",
            s
                ? getInitiative(s.dexterity, s.initiativeOverride ?? null, prof, s.initiativeProficiency)
                : (m!.initiative ?? getAttributeModifier(stats.dexterity).value),
            "Iniciativa",
        )
    if (roll === "ability" && Object.hasOwn(abilities, attr))
        return check(abilities[attr], getAttributeModifier(stats[attr]).value, abilities[attr])
    if (roll === "save" && Object.hasOwn(abilities, attr))
        return check(
            `Salvaguarda de ${abilities[attr]}`,
            s
                ? getSavingThrowBonus(s[attr], s.savingThrows?.[attr] ?? false, prof, attr)
                : getMonsterSavingThrowBonus(attr, stats, m!.savingThrows?.[attr], prof),
        )
    if (roll === "skill" && Object.hasOwn(SKILL_ATTRIBUTE_MAP, skill))
        return check(
            skill,
            s
                ? getSkillBonus(skill, s, s.skills?.[skill] ?? { proficient: false, expertise: false }, prof)
                : getMonsterSkillBonus(skill, stats, m!.skills?.[skill], prof),
        )
    if (roll === "magic" && s) {
        const k = s.spellcastingAttribute as AttributeType
        if (s.spellAttackBonusOverride != null) return check("Ataque mágico", s.spellAttackBonusOverride, "Manual")
        if (Object.hasOwn(abilities, k)) return check("Ataque mágico", getSpellAttackBonus(s[k], prof, null, k))
    }
    const attack = "attacks" in source ? source.attacks.find((a) => String(a._id) === choice) : undefined
    const action = m && input.group && /^\d+$/.test(choice) ? m[input.group]?.[Number(choice)] : undefined
    const bonus = String(attack?.attackBonus ?? action?.attackRoll ?? "").trim()
    if (roll === "attack" && /^[+-]?\d+$/.test(bonus)) return check("Ataque", Number(bonus), "Ataque")
    if (roll === "damage") {
        const parsed = damage(attack?.damageType ?? action?.hitRoll ?? "")
        if (parsed && !parsed.terms.length && mode === "normal") {
            // Apenas o servidor deriva dano fixo da ficha. A barra livre continua exigindo dados.
            return { label: "Dano", formula: { operation, mode, terms: [], modifierParts: [{ label: "Dano fixo", value: parsed.modifier }] } }
        }
        if (parsed && mode === "normal") return result("Dano", [{ label: "Dano", value: parsed.modifier }], parsed.terms)
    }
    return null
}
