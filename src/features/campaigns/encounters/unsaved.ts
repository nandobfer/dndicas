import { ENCOUNTER_LIMITS as L } from "./constants"
import type { AlternativeInput } from "./schema"
import type { Alternative } from "./types"

/** Texto digitado numa saída e ainda não gravado (DND-177). Módulo puro. */

export type ExitField = "title" | "minutes" | "condition" | "how" | "consequences"
export interface ExitDraft {
    /** A saída como estava na última digitação. */
    row: Alternative
    /** As saídas daquele momento, para ela continuar no mesmo lugar da lista. */
    order: readonly string[]
    text: Partial<Record<ExitField, string>>
}
export interface ExitRow {
    row: Alternative
    /** Não está mais no encontro: só o texto não gravado a mantém na tela. */
    gone: boolean
}

/** Só os algarismos valem, dentro do limite; vazio é "sem tempo previsto". */
export function minutesFrom(text: string): number | null {
    const digits = text.replace(/\D/g, "")
    return digits ? Math.min(L.minutes, Math.max(1, Number(digits))) : null
}

/** As saídas do encontro com as que sumiram no meio da digitação, cada uma onde estava: quem digita não perde o campo nem o foco. */
export function withUnsaved(alternatives: readonly Alternative[], drafts: ReadonlyMap<string, ExitDraft>): ExitRow[] {
    const rows: ExitRow[] = alternatives.map((row) => ({ row, gone: false }))
    for (const [id, { row, order }] of drafts) {
        if (rows.some((entry) => entry.row.id === id)) continue
        const place = order.indexOf(id)
        const [before, after] = [new Set(order.slice(0, place)), new Set(order.slice(place + 1))]
        const next = rows.findIndex((entry) => after.has(entry.row.id))
        rows.splice(next < 0 ? rows.findLastIndex((entry) => before.has(entry.row.id)) + 1 : next, 0, { row, gone: true })
    }
    return rows
}

/** A saída que sumiu, com o que foi digitado, pronta para voltar como uma nova do mestre. */
export function rescued({ row, text }: ExitDraft, id: string, waves: readonly { id: string }[]): AlternativeInput {
    const { kind, title, condition, how, consequences, minutes, waveId } = row
    const written = (field: Exclude<ExitField, "minutes">, value: string) => text[field]?.trim() ?? value
    return {
        id,
        kind,
        title: written("title", title) || title,
        condition: written("condition", condition),
        how: written("how", how),
        consequences: written("consequences", consequences),
        minutes: text.minutes === undefined ? minutes : minutesFrom(text.minutes),
        waveId: waves.some((wave) => wave.id === waveId) ? waveId : null,
    }
}
