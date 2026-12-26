import type { SkillName } from "@/features/character-sheets/types/character-sheet.types"
import { PREGEN_ROLE_LABELS, type PregenRole } from "./constants"

/** Equilíbrio do grupo preparado (DND-170), calculado das fichas e sem IA. Só avisa: nunca impede a aprovação. Módulo puro. */
export interface PregenStats {
    level: number
    hp: number
    armor: number
    /** Maior bônus entre os ataques. Nulo: a ficha não tem ataque com bônus. */
    attack: number | null
    /** Média de dano do ataque mais forte, sem contar ataques extras. */
    damage: number | null
    skills: SkillName[]
}
export interface PregenBalanceRow {
    id: string
    name: string
    role: PregenRole | null
    stats: PregenStats
}
export interface PregenBalance {
    rows: PregenBalanceRow[]
    notes: string[]
}

/** O dano da ficha em texto. O dado do editor é um `<span>` sem texto: sem isto, "1d8+3 cortante" viraria só "cortante". */
export const diceText = (html: string | null | undefined) =>
    String(html ?? "")
        .replace(/<span\b([^>]*)>[^<]*<\/span>/gi, (full, attrs: string) => {
            const read = (name: string) => new RegExp(`\\bdata-${name}=["']([^"']*)["']`, "i").exec(attrs)?.[1] ?? ""
            if (read("type") !== "dice-value") return full
            const bonus = Number(read("bonus")) || 0
            return `${read("qty")}d${read("faces")}${bonus > 0 ? `+${bonus}` : bonus || ""}`
        })
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim()

/** Média dos dados e do modificador de um texto como "2d6 + 3 cortante". Nulo: não há dado. */
export function averageDamage(text: string | null | undefined): number | null {
    const source = diceText(text).replace(/−/g, "-")
    const dice = [...source.matchAll(/(\d+)\s*d\s*(\d+)/gi)]
    if (!dice.length) return null
    const rolled = dice.reduce((sum, [, count, sides]) => sum + (Number(count) * (Number(sides) + 1)) / 2, 0)
    const flat = [...source.replace(/\d+\s*d\s*\d+/gi, " ").matchAll(/([+-])\s*(\d+)/g)].reduce((sum, [, sign, value]) => sum + (sign === "-" ? -1 : 1) * Number(value), 0)
    return rolled + flat
}
export function attackStats(attacks: readonly { attackBonus?: string | null; damageType?: string | null }[]): Pick<PregenStats, "attack" | "damage"> {
    const bonuses = attacks.flatMap(({ attackBonus }) => /[+-]?\d+/.exec(String(attackBonus ?? "").replace(/−/g, "-"))?.[0] ?? []).map(Number)
    const damages = attacks.flatMap(({ damageType }) => averageDamage(damageType) ?? [])
    return { attack: bonuses.length ? Math.max(...bonuses) : null, damage: damages.length ? Math.max(...damages) : null }
}

const median = (values: readonly number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}
const names = (rows: readonly PregenBalanceRow[]) => rows.map((row) => row.name).join(", ")
/** Perícias que quase toda aventura pede. */
const COMMON: readonly SkillName[] = ["Percepção", "Investigação", "Persuasão", "Furtividade"]

export function balanceOf(rows: readonly PregenBalanceRow[]): PregenBalance | null {
    if (rows.length < 2) return null
    const notes: string[] = []
    const levels = new Set(rows.map((row) => row.stats.level))
    if (levels.size > 1) notes.push(`Os níveis são diferentes: ${rows.map((row) => `${row.name} (${row.stats.level})`).join(", ")}.`)

    const roles = rows.flatMap((row) => row.role ?? [])
    // Sem saber a função de todos, dizer que falta uma seria chute.
    if (roles.length === rows.length && rows.length > 2) {
        for (const role of ["defender", "support"] as const) if (!roles.includes(role)) notes.push(`Ninguém tem a função de ${PREGEN_ROLE_LABELS[role].toLowerCase()}.`)
        for (const role of new Set(roles)) {
            const same = roles.filter((value) => value === role).length
            if (same > rows.length / 2) notes.push(`${same} de ${rows.length} personagens têm a mesma função: ${PREGEN_ROLE_LABELS[role].toLowerCase()}.`)
        }
    }

    // Só compara quem está no mesmo nível: entre níveis diferentes, a diferença é esperada.
    if (levels.size === 1) {
        const life = median(rows.map((row) => row.stats.hp))
        const fragile = rows.filter((row) => row.stats.hp < life * 0.6)
        if (fragile.length) notes.push(`Pontos de vida bem abaixo do grupo: ${names(fragile)}.`)
        const armor = median(rows.map((row) => row.stats.armor))
        const exposed = rows.filter((row) => armor - row.stats.armor >= 4)
        if (exposed.length) notes.push(`Classe de Armadura bem abaixo do grupo: ${names(exposed)}.`)
        const known = rows.filter((row) => row.stats.attack !== null)
        const attack = known.length ? median(known.map((row) => row.stats.attack!)) : 0
        const weak = known.filter((row) => attack - row.stats.attack! >= 3)
        if (weak.length) notes.push(`Bônus de ataque bem abaixo do grupo: ${names(weak)}.`)
    }
    const harmless = rows.filter((row) => row.stats.damage === null)
    if (harmless.length) notes.push(`Sem ataque com dano pronto na ficha: ${names(harmless)}.`)
    const uncovered = COMMON.filter((skill) => !rows.some((row) => row.stats.skills.includes(skill)))
    if (uncovered.length) notes.push(`Ninguém tem proficiência em ${uncovered.join(", ")}.`)
    return { rows: [...rows], notes }
}
