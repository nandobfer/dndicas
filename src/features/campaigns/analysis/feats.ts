import type { HpSource } from "../models/combat-facts"

/**
 * Feitos objetivos por jogador (DND-103): função pura sobre as rolagens e os fatos da mesa dentro dos intervalos gravados
 * (pausas ficam fora) e só dos jogadores. O atacante não é registrado, então existe dano sofrido, nunca causado.
 */
export type Span = { start: number; end: number }
export type RollFact = {
    id: string
    member: string
    at: number
    /** Valor mantido quando a rolagem é de um único d20; senão `null`. */
    natural: number | null
    total: number
    dice: number
}
export type HpFact = { id: string; member: string | null; at: number; source: HpSource; before: { hp: number; temp: number }; after: { hp: number; temp: number } }
export type FeatInput = { players: string[]; intervals: Span[]; rolls: RollFact[]; hp: HpFact[]; speech: Record<string, number> }

export const objectiveFeats = {
    criticals: { label: "Mais 20 naturais", criterion: "Rolagens de um d20 com resultado 20", minimum: 1 },
    fumbles: { label: "Mais 1 naturais", criterion: "Rolagens de um d20 com resultado 1", minimum: 1 },
    highest: { label: "Maior total em um d20", criterion: "Maior total de uma rolagem de um d20, a partir de 15", minimum: 15 },
    dice: { label: "Mais dados rolados", criterion: "Soma dos dados rolados, a partir de 5", minimum: 5 },
    damage: { label: "Mais dano sofrido", criterion: "Pontos de vida e temporários perdidos por dano", minimum: 1 },
    falls: { label: "Mais quedas a 0 PV", criterion: "Vezes em que os pontos de vida chegaram a 0", minimum: 1 },
    returns: { label: "Mais retornos de 0 PV", criterion: "Vezes em que recuperou pontos de vida estando com 0", minimum: 1 },
    speech: { label: "Mais tempo de fala", criterion: "Duração das falas transcritas, a partir de 1 minuto", minimum: 60000 },
} as const
export type ObjectiveFeat = keyof typeof objectiveFeats

export type Feat = {
    key: ObjectiveFeat
    label: string
    criterion: string
    /** Em ms para o tempo de fala. */
    value: number
    /** Todos os empatados. */
    members: string[]
    /** Rolagens ou fatos de origem, na ordem em que ocorreram. */
    sources: { member: string; id: string; at: number }[]
}

type Score = { value: number; sources: { id: string; at: number }[] }

export const within = (at: number, intervals: Span[]) => intervals.some((i) => at >= i.start && at <= i.end)

export function objectiveFeatsOf(input: FeatInput): Feat[] {
    const players = new Set(input.players)
    const rolls = input.rolls.filter((r) => players.has(r.member) && within(r.at, input.intervals)).sort((a, b) => a.at - b.at)
    const hp = input.hp.filter((f) => f.member !== null && players.has(f.member) && within(f.at, input.intervals)).sort((a, b) => a.at - b.at)
    const scores = Object.fromEntries(Object.keys(objectiveFeats).map((key) => [key, new Map<string, Score>()])) as Record<ObjectiveFeat, Map<string, Score>>
    const add = (key: ObjectiveFeat, member: string, amount: number, source?: { id: string; at: number }) => {
        const score = scores[key].get(member) ?? { value: 0, sources: [] }
        score.value += amount
        if (source) score.sources.push({ id: source.id, at: source.at })
        scores[key].set(member, score)
    }
    for (const roll of rolls) {
        add("dice", roll.member, roll.dice, roll)
        if (roll.natural === null) continue
        if (roll.natural === 20) add("criticals", roll.member, 1, roll)
        if (roll.natural === 1) add("fumbles", roll.member, 1, roll)
        const best = scores.highest.get(roll.member)
        const source = { id: roll.id, at: roll.at }
        if (!best || roll.total > best.value) scores.highest.set(roll.member, { value: roll.total, sources: [source] })
        else if (roll.total === best.value) best.sources.push(source)
    }
    for (const fact of hp) {
        const member = fact.member!
        const lost = fact.before.hp + fact.before.temp - fact.after.hp - fact.after.temp
        if (fact.source === "damage" && lost > 0) add("damage", member, lost, fact)
        if (fact.before.hp > 0 && fact.after.hp === 0) add("falls", member, 1, fact)
        if (fact.before.hp === 0 && fact.after.hp > 0) add("returns", member, 1, fact)
    }
    for (const [member, ms] of Object.entries(input.speech)) if (players.has(member)) add("speech", member, ms)

    return (Object.keys(objectiveFeats) as ObjectiveFeat[]).flatMap((key) => {
        const { label, criterion, minimum } = objectiveFeats[key]
        const value = Math.max(0, ...[...scores[key].values()].map((s) => s.value))
        if (value < minimum) return []
        const winners = input.players.filter((member) => scores[key].get(member)?.value === value)
        return [{ key, label, criterion, value, members: winners, sources: winners.flatMap((member) => scores[key].get(member)!.sources.map((s) => ({ member, ...s }))) }]
    })
}
