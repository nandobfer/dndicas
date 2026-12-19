import type { Entry } from "./schema"

export function mergeRolls(...groups: Entry[][]) {
    const rows = new Map<string, Entry>()
    for (const group of groups) for (const row of group) rows.set(row.result.rollId, row)
    return [...rows.values()].sort((a, b) => b.sequence - a.sequence)
}
