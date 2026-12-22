/**
 * Janelas da transcrição (DND-103). O corte usa o tamanho do texto da MÁQUINA, que nunca muda: corrigir uma fala altera só
 * a janela dela, e as demais são reaproveitadas pelo `inputHash`.
 */
export const WINDOW_CHARS = 24000

export function windowsOf<T>(rows: readonly T[], sizeOf: (row: T) => number, max = WINDOW_CHARS): T[][] {
    const out: T[][] = []
    let size = 0
    for (const row of rows) {
        const length = sizeOf(row)
        if (!out.length || (size && size + length > max)) {
            out.push([])
            size = 0
        }
        out.at(-1)!.push(row)
        size += length
    }
    return out
}
