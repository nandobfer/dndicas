import { ALTERNATIVE_OUTCOMES, ENCOUNTER_LIMITS as L } from "./constants"
import type { Range } from "./duration"
import { inWave } from "./lineup"
import type { AlternativeInput } from "./schema"
import type { Alternative, Unit, UsedAlternative } from "./types"

/** Saídas do encontro (DND-177): o que falta em cada uma, quais cabem no tempo e o que a IA pode trocar. Módulo puro. */

export type AlternativeGap = { kind: "sheet"; names: string[] } | { kind: "time" | "condition" | "wave" }
interface Table {
    units: readonly Unit[]
    waves: readonly { id: string; appliedAt: unknown }[]
    /** O que cada reforço acrescenta, em minutos. */
    extra: readonly { waveId: string; range: Range }[]
}
const extraOf = ({ waveId }: Pick<Alternative, "waveId">, extra: Table["extra"]) => extra.find((row) => row.waveId === waveId)?.range.max ?? null
/** Quanto a saída leva: o que o mestre previu ou, no reforço, o que a estimativa diz. */
export const minutesOf = (row: Alternative, extra: Table["extra"]) => row.minutes ?? (row.kind === "reinforcement" ? extraOf(row, extra) : null)

/** O que falta saber antes de usar. Nada disto trava a condução. */
export function gapsOf(row: Alternative, { units, waves, extra }: Table): AlternativeGap[] {
    const gaps: AlternativeGap[] = []
    if (row.kind === "reinforcement") {
        const names = row.waveId ? inWave(units, waves, row.waveId).filter((unit) => !unit.npcId).map((unit) => unit.name) : []
        if (!waves.some((wave) => wave.id === row.waveId)) gaps.push({ kind: "wave" })
        else if (names.length) gaps.push({ kind: "sheet", names: [...new Set(names)] })
    }
    if (minutesOf(row, extra) === null) gaps.push({ kind: "time" })
    if (!row.condition) gaps.push({ kind: "condition" })
    return gaps
}

export interface Exit {
    alternative: Alternative
    gaps: AlternativeGap[]
    minutes: number | null
    /** Nulo: falta a hora de terminar ou o tempo da saída. */
    fits: boolean | null
}
/** As que cabem primeiro, depois as que não se sabe e as que não cabem, cada grupo na ordem do mestre. `left`: o que falta da luta. */
export function exitsOf(alternatives: readonly Alternative[], table: Table, { free, left }: { free: number | null; left: Range | null }): Exit[] {
    const rank = (fits: boolean | null) => (fits ? 0 : fits === null ? 1 : 2)
    return alternatives
        .map((alternative): Exit => {
            const minutes = minutesOf(alternative, table.extra)
            // Um reforço não encerra a luta: ele soma ao que ainda falta dela.
            const whole = minutes === null ? null : alternative.kind !== "reinforcement" ? minutes : left && minutes + left.max
            return { alternative, gaps: gapsOf(alternative, table), minutes, fits: free === null || whole === null ? null : whole <= free }
        })
        .sort((a, b) => rank(a.fits) - rank(b.fits))
}

/** A saída que o pedido diz usar. Nula: ela não serve para esta ação. */
export function usedBy(row: Alternative, action: { type: "outcome" } | { type: "wave"; waveId: string }): UsedAlternative | null {
    const matches = action.type === "outcome" ? ALTERNATIVE_OUTCOMES[row.kind] !== null : row.kind === "reinforcement" && row.waveId === action.waveId
    return matches ? { id: row.id, kind: row.kind, title: row.title } : null
}

const replaceable = (row: Alternative) => row.origin === "ai" && !row.edited
/** O que a IA não pode trocar: o que o mestre escreveu ou mudou. */
export const keptByMaster = (rows: readonly Alternative[]) => rows.filter((row) => !replaceable(row))
/** A IA só acrescenta: as sugestões dela que ninguém mudou dão lugar às novas. */
export function withSuggestions(now: readonly Alternative[], fresh: readonly AlternativeInput[]): Alternative[] {
    const kept = keptByMaster(now)
    const name = ({ kind, title }: Pick<AlternativeInput, "kind" | "title">) => `${kind}:${title.toLocaleLowerCase("pt-BR")}`
    const known = new Set(kept.map(name))
    const added = fresh.filter((row) => !known.has(name(row)) && known.add(name(row)))
    return [...kept, ...added.map((row): Alternative => ({ ...row, origin: "ai", edited: false }))].slice(0, Math.max(L.alternatives, kept.length))
}
