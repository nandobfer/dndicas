import { applyDamage, applyHealing, sortInitiative } from "@/features/maddox/combat-rules"
import type { Command, Fight } from "./schema"

export const emptyFight = (): Fight => ({ revision: 0, encounter: "", status: "ended", round: 0, active: null, manual: false, slots: [] })
export function step(f: Fight, c: Command, dex: Map<string, number>, id: string) {
    const rows = f.slots,
        index = rows.findIndex((r) => r.key === f.active)
    const target = "key" in c ? rows.find((r) => r.key === c.key) : undefined
    const order = () => {
        f.manual = false
        f.slots = sortInitiative(
            rows.map((row) => ({
                row,
                actorKey: row.key,
                total: row.total ?? -Infinity,
                dexterity: dex.get(row.key) ?? 0,
                kind: row.key.startsWith("npc:") ? ("combatant" as const) : ("character" as const),
                joinIndex: row.join,
            })),
        ).map((x) => x.row)
    }
    if (c.action === "create") {
        if (f.status !== "ended") return false
        Object.assign(f, { status: "preparing", encounter: id, manual: false })
    } else if (f.status === "ended") return false
    else if (c.action === "end") Object.assign(f, emptyFight(), { revision: f.revision })
    else if (c.action === "add") {
        if (target || !dex.has(c.key)) return false
        rows.push({ key: c.key, join: Math.max(0, ...rows.map((r) => r.join)) + 1, total: null })
    } else if (c.action === "remove" && target) {
        rows.splice(rows.indexOf(target), 1)
        if (!rows.length) Object.assign(f, { status: "preparing", round: 0, active: null })
        else if (f.active === c.key) {
            if (index === rows.length) f.round++
            f.active = rows[index % rows.length].key
        }
    } else if (c.action === "move" && target && c.index < rows.length) {
        rows.splice(rows.indexOf(target), 1)
        rows.splice(c.index, 0, target)
        f.manual = true
    } else if (c.action === "initiative" && target) {
        target.total = c.total
        if (!f.manual) order()
    } else if (c.action === "sort") order()
    else if (c.action === "start" && rows.length && f.status === "preparing")
        Object.assign(f, { status: "running", active: rows[0].key, round: 1 })
    else if (f.status !== "running" || index < 0) return false
    else if (c.action === "next") {
        if (index === rows.length - 1) f.round++
        f.active = rows[(index + 1) % rows.length].key
    } else if (c.action === "previous" && (index || f.round > 1)) {
        if (!index) f.round--
        f.active = rows[(index + rows.length - 1) % rows.length].key
    } else if (c.action === "round+") f.round++
    else if (c.action === "round-" && f.round > 1) f.round--
    else return false
    f.revision++
    return true
}
export function adjust(life: { hpMax?: number | null; hpCurrent?: number | null; hpTemp?: number | null }, delta: number) {
    const max = life.hpMax
    if (!max || max < 1 || life.hpCurrent == null) return false
    const current = { hp: Math.min(max, life.hpCurrent), hpMax: max, tempHp: life.hpTemp ?? 0 }
    const next = delta < 0 ? applyDamage(current, -delta) : applyHealing(current, delta)
    life.hpCurrent = next.hp
    life.hpTemp = next.tempHp
    return true
}
