import { nameKey } from "../../journal/aliases"
import { STRUCTURE_LIMITS as L } from "../../structure/constants"
import { effective, type StructureContent } from "../../structure/types"
import type { StoredItem } from "./items"

/** Duas fichas que o mestre disse serem a mesma (DND-161). Módulo puro. */

function joined(a: StructureContent, b: StructureContent): StructureContent {
    const names = new Map([...a.aliases, b.title, ...b.aliases].map((name) => [nameKey(name), name]))
    names.delete(nameKey(a.title))
    const have = new Set(a.segments.map((row) => row.text))
    const known = new Set(a.relations.map((row) => row.id))
    return {
        ...a,
        aliases: [...names.values()],
        segments: [...a.segments, ...[...b.segments, ...(a.motivation && b.motivation ? [b.motivation] : [])].filter((row) => !have.has(row.text))],
        motivation: a.motivation ?? b.motivation,
        location: a.location ?? b.location,
        relations: [...a.relations, ...b.relations.filter((row) => !known.has(row.id))],
        steps: [...new Set([...a.steps, ...b.steps])],
        reward: [...new Set([a.reward, b.reward].filter(Boolean))].join("; "),
    }
}
const fits = (content: StructureContent) =>
    content.segments.length <= L.segments && content.segments.reduce((sum, row) => sum + row.text.length + 2, 0) <= L.sheet && content.aliases.length <= L.aliases && content.relations.length <= L.relations && content.steps.length <= L.steps && content.reward.length <= L.reward

/** Quem citava uma passa a citar a outra, sem repetição nem citação a si mesmo. */
function redirect(item: StoredItem, from: string, to: string): StoredItem {
    const text = JSON.stringify([item.machine, item.edit, item.update])
    if (!text.includes(from)) return item
    const tidy = <T extends Partial<StructureContent>>(content: T): T => ({
        ...content,
        ...(content.involved ? { involved: [...new Set(content.involved)] } : {}),
        ...(content.relations ? { relations: content.relations.filter((row, i, all) => row.id !== item.id && all.findIndex((other) => other.id === row.id) === i) } : {}),
        ...(content.location === item.id ? { location: null } : {}),
    })
    const [machine, edit, update] = JSON.parse(text.replaceAll(from, to)) as [StructureContent, StoredItem["edit"], StoredItem["update"]]
    return { ...item, machine: tidy(machine), edit: edit && tidy(edit), update: update && tidy(update) }
}

/**
 * Os itens que mudam quando `b` passa a fazer parte de `a`; `null` quando não dá para juntar agora (uma delas já foi decidida, está
 * bloqueada ou o texto não cabe numa só). Nesse caso vale só a resposta, na próxima rodada.
 */
export function joinSheets(a: StoredItem, b: StoredItem, items: readonly StoredItem[]): StoredItem[] | null {
    if ([a, b].some((item) => item.status !== "pending" || item.locked)) return null
    const machine = joined(a.machine, b.machine)
    const now = joined(effective(a), effective(b))
    if (!fits(machine) || !fits(now)) return null
    // O que o mestre escreveu em qualquer uma das duas continua sendo dele.
    const keys = [...new Set([...Object.keys(a.edit ?? {}), ...Object.keys(b.edit ?? {}).filter((key) => key !== "title" && key !== "order")])] as (keyof StructureContent)[]
    const edit = keys.length ? (Object.fromEntries(keys.map((key) => [key, now[key]])) as Partial<StructureContent>) : null
    const holds = [...new Set([...(a.holds ?? []), ...(b.holds ?? [])])]
    const whole: StoredItem = { ...a, machine, edit, options: [...new Set([...a.options, ...b.options])], alerts: [...new Set([...a.alerts, ...b.alerts])], ...(holds.length ? { holds } : {}), ...(a.included || b.included ? { included: true as const } : {}) }
    return [whole, ...items.filter((item) => item.id !== a.id && item.id !== b.id)].map((item) => redirect(item, b.id, a.id)).filter((item) => item.id === a.id || !items.includes(item))
}
