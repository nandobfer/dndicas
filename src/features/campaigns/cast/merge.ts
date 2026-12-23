/** Refazer a ficha sem perder o que o mestre mudou (DND-135). Módulo puro. */

type Block = Record<string, unknown>
/** Da ficha na mesa, e não do texto dela: refazer nunca toca. */
const OWN = new Set(["image", "status", "name"])

const blank = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length) || (typeof value === "object" && value !== null && !Array.isArray(value) && !Object.keys(value).length)
function stable(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stable)
    if (!value || typeof value !== "object") return value
    return Object.fromEntries(
        Object.entries(value as Block)
            .filter(([key, item]) => key !== "_id" && !blank(item))
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, stable(item)]),
    )
}
export const sameValue = (a: unknown, b: unknown) => (blank(a) && blank(b)) || JSON.stringify(stable(a)) === JSON.stringify(stable(b))

/** `written`: como a ficha foi escrita da última vez; `current`: como está; `next`: a versão nova. */
export function mergeSheet(written: Block, current: Block, next: Block): { block: Block; suggestion: Block } {
    const block: Block = { ...current }
    const suggestion: Block = {}
    for (const key of new Set([...Object.keys(written), ...Object.keys(next)])) {
        if (OWN.has(key) || sameValue(current[key], next[key])) continue
        if (sameValue(current[key], written[key])) block[key] = next[key] ?? null
        else if (!blank(next[key])) suggestion[key] = next[key]
    }
    for (const key of Object.keys(block)) if (block[key] === null) delete block[key]
    return { block, suggestion }
}
