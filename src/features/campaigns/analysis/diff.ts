/** Comparação linha a linha entre o texto do diário e o proposto (DND-103). */
export type DiffLine = { type: "same" | "added" | "removed"; text: string }

export const diffLines = (before: string, after: string): DiffLine[] => diffRows(before ? before.split("\n") : [], after ? after.split("\n") : [])

export function diffRows(a: string[], b: string[]): DiffLine[] {
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start]) start++
    let end = 0
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
    const left = a.slice(start, a.length - end),
        right = b.slice(start, b.length - end)
    const same = (text: string): DiffLine => ({ type: "same", text })
    const middle: DiffLine[] = []
    // Trechos enormes e todos diferentes: mostra troca inteira em vez de travar a tela.
    if (left.length * right.length > 1_000_000) middle.push(...left.map((text): DiffLine => ({ type: "removed", text })), ...right.map((text): DiffLine => ({ type: "added", text })))
    else {
        const common = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1))
        for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) common[i]![j] = left[i] === right[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
        let i = 0,
            j = 0
        while (i < left.length || j < right.length) {
            if (i < left.length && j < right.length && left[i] === right[j]) {
                middle.push(same(left[i++]!))
                j++
            } else if (i < left.length && (j >= right.length || common[i + 1]![j]! >= common[i]![j + 1]!)) middle.push({ type: "removed", text: left[i++]! })
            else middle.push({ type: "added", text: right[j++]! })
        }
    }
    return [...a.slice(0, start).map(same), ...middle, ...a.slice(a.length - end).map(same)]
}
