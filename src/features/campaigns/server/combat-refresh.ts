const hub = globalThis as typeof globalThis & { __combatRefresh?: Set<(id: string) => void> }
export const listeners = (hub.__combatRefresh ??= new Set())
export function refreshCombat(id: string) {
    for (const listener of listeners) listener(id)
}
