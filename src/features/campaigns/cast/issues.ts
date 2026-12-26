import type { z } from "zod"
import type { createMonsterSchema } from "@/features/monsters/api/validation"
import type { MonsterChallengeRating } from "@/features/monsters/types/monsters.types"
import { getAttributeModifier, getMonsterHitPointAverage, getMonsterProficiencyBonus } from "@/features/monsters/utils/monster-calculations"
import type { CastTrace, SheetIssue } from "./types"

/** Contas que não fecham numa ficha: o que dá para acertar sozinho e o que só o mestre decide (DND-181). Módulo puro. */

type Block = z.infer<typeof createMonsterSchema>
type LifeBlock = Pick<Block, "hitPointsFormula" | "attributes">
const ATTACKS = ["actions", "bonusActions", "reactions", "legendaryActions"] as const
/** Diferença de arredondamento aceita entre o PV escrito e a média. */
const ROUNDING = 1
const signed = (value: number) => `${value >= 0 ? "+" : ""}${value}`

/** `life`: o PV que veio escrito ao lado dos dados. */
export function sheetIssues(block: Block, life: number | null = null): SheetIssue[] {
    const out: SheetIssue[] = []
    const { hitPointsFormula: formula, attributes, challengeRating } = block
    const field = "hitPointsFormula"
    const average = getMonsterHitPointAverage(formula)
    if (average === null) out.push({ kind: "formula", field, label: null, written: null, computed: null })
    else if (life !== null && Math.abs(life - average) > ROUNDING) out.push({ kind: "life", field, label: null, written: life, computed: average })
    const dice = /(\d+)\s*d\s*\d+(?:\s*([+-])\s*(\d+))?/i.exec(formula)
    if (dice) {
        const bonus = dice[3] ? Number(dice[3]) * (dice[2] === "-" ? -1 : 1) : 0
        const expected = Number(dice[1]) * getAttributeModifier(attributes.constitution)
        if (bonus !== expected) out.push({ kind: "bonus", field, label: null, written: bonus, computed: expected })
    }
    const proficiency = getMonsterProficiencyBonus(challengeRating as MonsterChallengeRating, block.proficiencyBonusOverride)
    const usual = new Set(Object.values(attributes).flatMap((value) => [getAttributeModifier(value), getAttributeModifier(value) + proficiency]))
    for (const list of ATTACKS) for (const row of block[list]) if (row.attackRoll !== undefined && !usual.has(row.attackRoll)) out.push({ kind: "attack", field: list, label: row.label, written: row.attackRoll, computed: null })
    return out
}

export function issueText({ kind, label, written, computed }: SheetIssue): string {
    if (kind === "formula") return "A fórmula de PV não dá para calcular. Confira a vida."
    if (kind === "life") return `O PV escrito (${written}) não bate com a média da fórmula (${computed}).`
    if (kind === "bonus") return `O bônus de PV (${written}) não é o da Constituição (${computed}).`
    return `O ataque de “${label}” (${signed(written ?? 0)}) não combina com os atributos e o nível de desafio.`
}

/** As frases que as fichas de antes da DND-181 guardaram no lugar dos dados. */
const LEGACY: readonly [RegExp, (match: RegExpExecArray) => SheetIssue][] = [
    [/^A fórmula de PV não dá para calcular/, () => ({ kind: "formula", field: "hitPointsFormula", label: null, written: null, computed: null })],
    [/^O PV não pôde ser calculado e começou em 1/, () => ({ kind: "formula", field: "hitPointsFormula", label: null, written: null, computed: null })],
    [/^O PV escrito \((\d+)\) não bate com a média da fórmula \((-?\d+)\)/, (match) => ({ kind: "life", field: "hitPointsFormula", label: null, written: Number(match[1]), computed: Number(match[2]) })],
    [/^O bônus de PV \((-?\d+)\) não é o da Constituição \((-?\d+)\)/, (match) => ({ kind: "bonus", field: "hitPointsFormula", label: null, written: Number(match[1]), computed: Number(match[2]) })],
    [/^O ataque de “(.*)” \(([+-]?\d+)\) não combina/, (match) => ({ kind: "attack", field: "actions", label: match[1]!, written: Number(match[2]), computed: null })],
]
const legacyIssue = (text: string): SheetIssue | null => {
    for (const [pattern, read] of LEGACY) {
        const match = pattern.exec(text)
        if (match) return read(match)
    }
    return null
}

export interface IssueSource {
    /** Ausente nas fichas de antes da DND-181. */
    issues?: readonly SheetIssue[]
    warnings: readonly string[]
    /** Conflitos que o mestre já decidiu. */
    resolved?: readonly string[]
    /** A ficha como o elenco a escreveu. */
    written: Record<string, unknown> | null
    hp: "average" | "roll"
}
export const issueId = ({ kind, written, computed }: SheetIssue) => `${kind}:${written ?? ""}:${computed ?? ""}`
/** Muda o PV com que a criatura entra na mesa. O resto é observação, e a ficha pode ser usada como está. */
export const needsDecision = ({ kind }: Pick<SheetIssue, "kind">) => kind === "life" || kind === "formula"

export function issuesOf({ issues, warnings }: Pick<IssueSource, "issues" | "warnings">): SheetIssue[] {
    const found = issues ?? warnings.flatMap((text) => legacyIssue(text) ?? [])
    // A fórmula que não dá para calcular deixava duas frases.
    return found.filter((issue, i) => !needsDecision(issue) || found.findIndex((other) => issueId(other) === issueId(issue)) === i)
}
/** O que o mestre pode conferir se quiser. */
export const optionalNotes = (source: Pick<IssueSource, "issues" | "warnings">): string[] =>
    source.issues ? source.issues.filter((issue) => !needsDecision(issue)).map(issueText) : source.warnings.filter((text) => !needsDecision(legacyIssue(text) ?? { kind: "attack" }))

/** Como a ficha está na mesa agora. */
export interface TableSheet {
    hpMax: number
    formula: string
}
/** O conflito ainda existe nesta ficha? Quem mudou o PV ou a fórmula depois de escrita já decidiu. */
function stands(issue: SheetIssue, sheet: TableSheet, { written, hp }: Pick<IssueSource, "written" | "hp">): boolean {
    if (typeof written?.hitPointsFormula === "string" && written.hitPointsFormula.trim() !== sheet.formula.trim()) return false
    // Sem conta possível, a ficha nasceu com 1 PV.
    if (issue.kind === "formula") return sheet.hpMax === 1
    if (sheet.hpMax === issue.written) return false
    // O PV rolado é diferente da média por natureza.
    return hp === "roll" || sheet.hpMax === issue.computed
}
/** Os conflitos que esperam o mestre, conferidos com as fichas de agora. Sem ficha, ainda não há o que decidir. */
export const openIssues = (source: IssueSource, sheets: readonly TableSheet[]): SheetIssue[] =>
    issuesOf(source).filter((issue) => needsDecision(issue) && !source.resolved?.includes(issueId(issue)) && sheets.some((sheet) => stands(issue, sheet, source)))

/* ------------------------------------------------------------------ correção */

/** O livro, o catálogo ou o pedido do mestre disseram o PV: nada muda sozinho. */
export const lifeProtected = (trace: readonly Pick<CastTrace, "field" | "origin">[]) => trace.some((row) => row.field === "hitPointsFormula" && row.origin !== "ai")

/**
 * Acerta a fórmula sem IA, só quando duas evidências concordam: com o bônus da Constituição, a média bate com o PV escrito. Nulo: não dá
 * para saber qual dos números é o certo.
 */
export function recalculate({ hitPointsFormula, attributes }: LifeBlock, life: number | null): string | null {
    const dice = /^\s*(\d+)\s*d\s*(\d+)\s*(?:[+-]\s*\d+)?\s*$/i.exec(hitPointsFormula)
    if (!dice || life === null) return null
    const bonus = Number(dice[1]) * getAttributeModifier(attributes.constitution)
    const formula = `${dice[1]}d${dice[2]}${bonus ? ` ${bonus > 0 ? "+" : "-"} ${Math.abs(bonus)}` : ""}`
    const average = getMonsterHitPointAverage(formula)
    return average !== null && average > 0 && Math.abs(average - life) <= ROUNDING ? formula : null
}

/** A correção só vale se a conta fechar em um dos números que já estavam na ficha: um terceiro valor não é correção. */
export function validFix(issue: SheetIssue, formula: string): boolean {
    const average = getMonsterHitPointAverage(formula)
    if (average === null || average < 1) return false
    if (issue.kind !== "life") return true
    return [issue.written, issue.computed].some((value) => value !== null && Math.abs(value - average) <= ROUNDING)
}
