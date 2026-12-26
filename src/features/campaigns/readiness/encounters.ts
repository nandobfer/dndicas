import type { PartyDto, PartyEncounterDto } from "../adventures/types"

/** O que o lobby conta sobre os encontros preparados (DND-171). A conta é a da Preparação; aqui só se lê o resultado. Módulo puro. */

const SHOWN = 3
const titles = (rows: readonly PartyEncounterDto[]) => {
    const names = rows.slice(0, SHOWN).map(({ title }) => `“${title}”`)
    return rows.length > SHOWN ? `${names.join(", ")} e mais ${rows.length - SHOWN}` : names.join(", ")
}
const encounters = (count: number) => `${count} ${count === 1 ? "encontro" : "encontros"}`

export function encountersReading(pages: readonly PartyDto[]): { any: boolean; group: string; lines: string[] } {
    const { heroes, expected, planned, total } = pages[0]!
    const rows = pages.flatMap(({ items }) => items)
    const party = expected ?? planned
    const group = heroes.length
        ? `Contando ${heroes.map(({ name, level }) => `${name}${level ? ` (nível ${level})` : " (sem nível)"}`).join(", ")}.`
        : party
          ? `Ainda sem fichas de jogadores: vale o grupo previsto, ${party.size} de nível ${party.level}.`
          : "Ainda sem fichas de jogadores nem grupo previsto."
    if (!total) return { any: false, group, lines: ["Nenhum encontro preparado ainda."] }
    const missing = rows.filter(({ gap, rating }) => gap || !rating)
    // `goal`, e não `target`: é a dificuldade que “Ver ajustes” persegue, inclusive a escolhida para o grupo previsto.
    const off = rows.filter(({ gap, rating, goal }) => !gap && rating && rating !== goal)
    const lines = [
        ...(off.length ? [`${encounters(off.length)} fora da dificuldade que você quer: ${titles(off)}.`] : []),
        ...(missing.length ? [`${encounters(missing.length)} sem dados suficientes para calcular: ${titles(missing)}.`] : []),
        ...(!off.length && !missing.length ? [rows.length === 1 ? "O encontro está na dificuldade que você quer." : `Os ${rows.length} encontros estão na dificuldade que você quer.`] : []),
        ...(rows.length < total ? [`Esta leitura cobre ${rows.length} dos ${total} encontros. Veja os demais em “Ver ajustes”.`] : []),
    ]
    return { any: true, group, lines }
}
