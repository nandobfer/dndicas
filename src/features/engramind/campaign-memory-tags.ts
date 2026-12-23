/** Tags de turno das memórias de campanha. Separadas do formato porque a tela do jogo as lê e não pode levar o `node:crypto`. */

export const TURN_TAG = "turno:"
/**
 * Instante da gravação no relógio do dndicas (DND-44): a volta a um turno compara cada revisão de uma memória com o
 * retrato do turno (`takenAt`) sem depender do relógio do Engramind. Reservada: não aparece no Diário.
 */
export const WRITTEN_TAG = "gravado:"

/** Turno (`turno:<n>`) de uma lista de tags; `null` sem a tag. */
export function turnOfTags(tags: readonly string[] | null | undefined): number | null {
    const value = Number((tags ?? []).find((tag) => tag.startsWith(TURN_TAG))?.slice(TURN_TAG.length))
    return Number.isInteger(value) && value > 0 ? value : null
}

/** Instante da gravação (`gravado:<ms>`); `null` nas gravações anteriores à DND-44. */
export function writtenAtOfTags(tags: readonly string[] | null | undefined): number | null {
    const value = Number((tags ?? []).find((tag) => tag.startsWith(WRITTEN_TAG))?.slice(WRITTEN_TAG.length))
    return Number.isFinite(value) && value > 0 ? value : null
}
