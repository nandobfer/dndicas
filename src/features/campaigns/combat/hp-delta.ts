import type { Change } from "./schema"

export const MAX_HP_DELTA = 1_000_000
/** Texto do ajuste rápido de PV. O sinal é obrigatório: sem ele, `5` poderia ser dano ou cura. */
export function parseHpDelta(text: string): Extract<Change, { action: "damage" | "heal" }> | undefined {
    const value = text.trim()
    if (!/^[+-]\d+$/.test(value)) return
    const amount = Number(value.slice(1))
    if (amount < 1 || amount > MAX_HP_DELTA) return
    return { action: value.startsWith("-") ? "damage" : "heal", amount }
}
