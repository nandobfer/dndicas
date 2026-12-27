import type { z } from "zod"
import type { createMonsterSchema } from "@/features/monsters/api/validation"
import type { MonsterChallengeRating } from "@/features/monsters/types/monsters.types"
import { getAttributeModifier, getMonsterHitPointAverage, getMonsterProficiencyBonus } from "@/features/monsters/utils/monster-calculations"
import { foldText, phrasePattern } from "../materials/text"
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
    if (average === null) out.push({ kind: "formula", field, label: null, written: life, computed: null })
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

const LIFE = "(?:pontos? de (?:vida|golpe)|pvs?|hp|hit points?)"
/** Entre o rótulo e o número só cabem ligações: em "105 PV e CA 15", o 15 não é PV. */
const GAP = "(?:[\\s:=(|*-]|(?:maxim[oa]s?|total|totais|sao|iguais a|igual a|de)(?![a-z])){0,8}"
/** Dados soltos ("PV 14d8") não dizem um valor. */
const NUMBER = "(\\d+)(?!\\d|\\s*d\\s*\\d)"
/** "PV 105", "105 pontos de vida". Em "CA 15 PV 105", o número é o que vem depois. */
const STATED = new RegExp(`(?<![a-z0-9])${LIFE}(?![a-z])${GAP}${NUMBER}|(?<![\\d.,])(\\d+) (?:${LIFE}|de vida)(?![a-z])(?!${GAP}${NUMBER})`, "g")
/*
 * De quem é o PV. Texto livre em volta do número pode dar outro dono a ele, antes ou depois, de infinitas formas ("Mira tem 60 PV. Os 60 são do
 * ogro."), então não se procura por elas: só prova o que não tem texto livre. Ou a fonte inteira é a afirmação, ou é a ficha impressa no livro.
 */
const HAS = "(?:tem|possui|possuem|conta com|contam com|has|have)(?: (?:um total de|exatamente))?"
const TYPE = "(?:humanoide|besta|fera|monstruosidade|constructo|construto|dragao|elemental|feerico|fada|infernal|corruptor|demonio|diabo|abissal|celestial|gigante|gosma|limo|planta|morto[- ]vivo|aberracao|humanoid|beast|monstrosity|construct|dragon|fey|fiend|giant|ooze|plant|undead|aberration)"
const SIZE = "(?:miud[oa]|pequen[oa]|medi[oa]|grande|enorme|imens[oa]|colossal|tiny|small|medium|large|huge|gargantuan)"
/** Entre parênteses só cabe o que a ficha põe ali. Uma anotação livre ("(valores do ogro)") pode trazer outro dono. */
const DICE = "(?: ?\\([\\dd +x*-]*\\))?"
const RACE = "(?: ?\\((?:qualquer raca|any race|[a-z-]+(?:(?:, ?| ou | or )[a-z-]+)*)\\))?"
const GEAR = "(?: ?\\((?:(?:[+-]?\\d+|,|e|and|ou|or|com|with|sem|de|armaduras?|natural|arcana|cota|malha|talas|aneis|couro|batido|acolchoad[oa]|peles|gibao|peitoral|brunea|meia|placas|escudos?|armou?r|mage|leather|studded|padded|hide|chain|shirt|scale|mail|breastplate|half|plate|ring|splint|shield)(?![a-z0-9]) ?)+\\))?"
const ALIGNMENT = "(?:, ?(?:(?:neutr[oa]|leal|caotic[oa]|bo[am]|bom|mau|ma|verdadeir[oa]|sem|nao|qualquer|alinhamento|alinhad[oa]|tendencia|tipicamente|geralmente|e|ou|any|alignment|lawful|chaotic|neutral|good|evil|unaligned|typically)(?![a-z]) ?)+)?"
/** "Humanoide Médio (humano), Neutro": a linha abaixo do nome nas fichas impressas. */
const KIND = `(?:(?:${TYPE}${RACE} ${SIZE}|${SIZE} ${TYPE})(?![a-z])${RACE}${ALIGNMENT}[\\s,;|]*)?`
const ARMOR = `(?:(?:classe de armadura|armor class|ca|ac)[ :]*\\d+${GEAR}[\\s,;|]*(?:e )?)?`
const INITIATIVE = `(?:(?:iniciativa|initiative)[ :]*[+-]?\\d+${DICE}[\\s,;|]*(?:e )?)?`
const STATS = `${KIND}${ARMOR}${INITIATIVE}`
/** O nome é o sujeito: " tem ", ", a curandeira, tem ". */
const SUBJECT = new RegExp(`^(?:,[^,.;:()\\n]{1,60},)?\\s${HAS}\\s${ARMOR}$`)
/** Sem verbo: " com ", ou a ficha dele (": CA 15 "). Só uma vírgula não liga: em "Mira, 60 PV é a vida do ogro", a frase fala com ela. */
const LABEL = new RegExp(`^(?:\\s(?:com|with)\\s${ARMOR}|\\s*[:(|–—-]?\\s*${STATS})$`)
/** Antes do nome, quando a fonte inteira é a afirmação. */
const START = /^\s*(?:(?:a|o|as|os|the|cada) )?$/
/** O nome abre a ficha no livro. Uma quebra de linha sozinha pode estar no meio da frase. */
const OPENING = /(?:^\s*|[.;!?]\s*|\n\s*\n\s*|\n\s*[-•–]\s*)(?:(?:a|o|as|os|the|cada) )?$/
/** No pedido do mestre, que já é sobre este participante, o nome pode faltar. */
const IMPLIED = new RegExp(`^\\s*(?:(?:el[ae]s?|cada uma?|tod[ao]s|amb[ao]s|a ficha|he|she|they|it|each) )?(?:(?:${HAS}|deve ter|devem ter|quero|use|com|deixe com) )?${ARMOR}$`)
/** Os números que acompanham o PV na ficha: "máximo", ", CA 12 (escudo)", ", deslocamento 9 m". */
const STAT = `(?:(?:classe de armadura|armor class|ca|ac)[ :]*\\d+${GEAR}|(?:iniciativa|initiative|nd|cr|(?:deslocamento|velocidade|speed)(?: de)?|voo|natacao|escalada|escavacao|fly|swim|climb|burrow)[ :]*[+-]?\\d+(?:[.,/]\\d+)?(?: ?(?:m|metros?|pes|ft|feet)(?![a-z]))?${DICE})(?![a-z0-9])`
const FIGURES = `${DICE}(?:\\s*(?:maxim[oa]s?|total|no total|cada)(?![a-z]))*(?:[\\s,;.|]*(?:\\s(?:e|and)\\s+)?${STAT})*`
/** O que vem depois, na ficha impressa. */
const SECTION = "(?:(?:for|str)\\s+(?:des|dex|\\d)|(?:forca|strength|pericias|skills|sentidos|senses|idiomas|languages|salvaguardas|testes? de resistencia|saving throws|nivel de desafio|desafio|challenge(?: rating)?)(?=[\\s:]+(?!d[eoa]s?(?![a-z])|of(?![a-z]))))"
/** Os campos que a afirmação traz antes e depois do PV: o 19 de "tem CA 19 e 19 PV" já tem dono. Fora dela, até um campo pode ser a errata ("a CA 19 foi copiada para o PV"). */
const LEADING = new RegExp(`${ARMOR}${INITIATIVE}$`)
const ABILITY = "(?:for(?:ca)?|str(?:ength)?|des(?:treza)?|dex(?:terity)?|con(?:stituicao|stitution)?|int(?:eligencia|elligence)?|sab(?:edoria)?|wis(?:dom)?|car(?:isma)?|cha(?:risma)?)"
const SCORE = "\\d+(?!\\d)(?: ?\\([+−–-] ?\\d+\\))?"
const PAIR = `${ABILITY}[\\s:]+${SCORE}`
/** Os atributos, logo abaixo dos números: "FOR 10 (+0) DES 12 (+1)", ou os nomes numa linha e os valores na outra. Texto na mesma linha desfaz o bloco. */
const ABILITIES = `(?:${PAIR}(?:[\\s,;|]+${PAIR}){0,5}|${[6, 5, 4, 3, 2].map((n) => `${ABILITY}(?:[ |]+${ABILITY}){${n - 1}}[\\s|]+${SCORE}(?:[\\s,|]+${SCORE}){${n - 1}}`).join("|")})(?=[ .;|]*(?:\\n|$))`
/** Do PV em diante, o que é campo da própria ficha, até a primeira linha em branco: outro parágrafo já pode ser a errata. */
const DECLARED = new RegExp(`^${FIGURES}(?:[)|.;!\\s]*\\n *${ABILITIES})?`)
const TAIL = `^${FIGURES}[)|.;!\\s]*`
const ENDS = new RegExp(`${TAIL}$`)
const PRINTED = new RegExp(`${TAIL}(?:$|(?<=\\n *)${SECTION})`)
/** Do nome ao PV, numa ficha impressa, cabem só o tipo e a CA. */
const BLOCK = 250

/**
 * O PV que as fontes dizem ser deste participante. O mesmo número solto em qualquer fonte ("os 60 são do ogro") ou um pedido do mestre que não
 * seja a afirmação ("mais forte", "esses valores são do ogro") deixam a dúvida, e a dúvida é dele.
 */
export function statedLife(passages: Iterable<{ text: string; master: boolean }>, name: string): number[] {
    const out = new Set<number>()
    const loose = new Set<number>()
    const pattern = phrasePattern(name)
    for (const { text, master } of passages) {
        const lines = foldText(text).replace(/[*_#]+/g, "").replace(/[^\S\n]+/g, " ")
        const named = pattern ? [...lines.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "gu"))] : []
        const own = (from: number, after: string) =>
            named.some((match) => {
                const end = match.index + match[0].length
                if (end > from || from - end > BLOCK) return false
                const [before, link] = [lines.slice(0, match.index), lines.slice(end, from)]
                if (START.test(before) && ENDS.test(after)) return SUBJECT.test(link) || LABEL.test(link)
                if (master || !LABEL.test(link) || !PRINTED.test(after)) return false
                // O nome sozinho na linha é o título da ficha.
                return OPENING.test(before) || (/(?:^|\n) ?$/.test(before) && /^ ?\n/.test(lines.slice(end)))
            })
        /** As afirmações, com os campos delas. Só ali um número igual ao PV não é contestação: fora, até "CA 19 (+2)", "+19" ou "19 m" pode ser a errata. */
        const proof: [number, number][] = []
        for (const match of lines.matchAll(STATED)) {
            const before = lines.slice(0, match.index)
            const after = lines.slice(match.index + match[0].length)
            if (!own(match.index, after) && !(master && IMPLIED.test(before) && ENDS.test(after))) continue
            out.add(Number(match[1] ?? match[2]))
            proof.push([LEADING.exec(before)!.index, match.index + match[0].length + (DECLARED.exec(after.split(/\n\s*\n/)[0]!)?.[0].length ?? 0)])
        }
        if (master && !proof.length && lines.trim()) return []
        for (const match of lines.matchAll(/\d+/g)) if (!proof.some(([start, end]) => start <= match.index && match.index < end)) loose.add(Number(match[0]))
    }
    // Contestado um dos números, os outros também não provam nada.
    return [...out].some((value) => loose.has(value)) ? [] : [...out]
}

/**
 * A correção só vale se a conta fechar em um dos números que já estavam na ficha, e se as fontes disserem que é esse (`stated`). Repetir a
 * fórmula, ou escolher um dos dois sem prova, deixa a decisão com o mestre.
 */
export function validFix(issue: SheetIssue, formula: string, stated: readonly number[]): boolean {
    const average = getMonsterHitPointAverage(formula)
    if (average === null || average < 1) return false
    const near = (value: number | null) => value !== null && Math.abs(value - average) <= ROUNDING
    // Sem conta possível, não havia dois valores: basta não contrariar o PV escrito.
    if (issue.kind !== "life") return issue.written === null || near(issue.written)
    return (near(issue.written) || near(issue.computed)) && stated.length > 0 && stated.every(near)
}
/** Há prova para um dos dois valores? Sem ela, nenhuma resposta serviria. */
export const provable = (issue: SheetIssue, stated: readonly number[]) => issue.kind !== "life" || (stated.length > 0 && [issue.written, issue.computed].some((value) => value !== null && stated.every((other) => Math.abs(other - value) <= ROUNDING)))
