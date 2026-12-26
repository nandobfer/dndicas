import { nameKey } from "../journal/aliases"
import type { StorySection, StructureAlert, StructureKind } from "./constants"
import type { StructureContent, StructureItem } from "./types"

/**
 * O que acontece com cada item quando a estruturação é refeita (DND-128): nada que o mestre decidiu, escreveu ou bloqueou é
 * trocado em silêncio. Módulo puro.
 */

export interface StructureDraft {
    /** Item que a IA disse estar atualizando. */
    id: string | null
    kind: StructureKind
    section: StorySection | null
    content: StructureContent
    alerts: StructureAlert[]
    target: string | null
    options: string[]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Campos diferentes entre duas versões. A posição sozinha não é novidade. */
export function changedFields<T extends { order: number }>(before: T, after: T): Partial<T> | null {
    const fields = (Object.keys(after) as (keyof T)[]).filter((key) => key !== "order" && !same(before[key], after[key]))
    return fields.length ? (Object.fromEntries(fields.map((key) => [key, after[key]])) as Partial<T>) : null
}

/** O tempo e o tipo de desfecho são estimativas (DND-169): sozinhos não são novidade, e uma leitura sem eles não apaga os que havia. */
function newsOf(before: StructureContent, after: StructureContent) {
    const { time: _time, outcome: _outcome, ...rest } = changedFields(before, after) ?? {}
    return Object.keys(rest).length ? rest : null
}
const withEstimates = (machine: StructureContent, { time, outcome }: StructureContent): StructureContent => (time || outcome ? { ...machine, ...(time ? { time } : {}), ...(outcome ? { outcome } : {}) } : machine)

/** O bastante para reconhecer um item; serve também às partes de um capítulo (DND-129). */
interface Known {
    id: string
    kind: string
    section: string | null
    machine: { title: string; aliases?: readonly string[] }
    edit: { title?: string } | null
}
type Incoming = Pick<Known, "kind" | "section"> & { id: string | null; content: { title: string; aliases?: readonly string[] } }
const slot = (item: { kind: string; section: string | null }) => `${item.kind}:${item.section ?? ""}`

/** Qual item cada rascunho atualiza. O código da IA só vale para o mesmo tipo; sem ele, decide o nome, se for único. `alone`: seções com um item só. */
export function matchDrafts<T extends Known>(items: readonly T[], drafts: readonly Incoming[], alone: (section: string) => boolean = () => true): (T | null)[] {
    const free = new Map(items.map((item) => [item.id, item]))
    const take = (item: T | undefined) => {
        if (item) free.delete(item.id)
        return item ?? null
    }
    // Primeiro todos os códigos: um nome parecido não pode tomar o item que outro rascunho cita.
    const claimed = drafts.map((draft) => {
        const item = draft.id ? free.get(draft.id) : undefined
        return take(item && slot(item) === slot(draft) ? item : undefined)
    })
    return drafts.map((draft, i) => {
        if (claimed[i]) return claimed[i]
        const peers = [...free.values()].filter((item) => slot(item) === slot(draft))
        if (draft.section && alone(draft.section)) return take(peers[0])
        const key = nameKey(draft.content.title)
        const named = peers.filter((item) => [item.machine.title, item.edit?.title].some((title) => title && nameKey(title) === key))
        if (named.length) return take(named.length === 1 ? named[0] : undefined)
        // Nome traduzido ou unido noutra rodada: o apelido também reconhece, se for de um só.
        const other = new Set((draft.content.aliases ?? []).map(nameKey))
        const known = peers.filter((item) => (item.machine.aliases ?? []).some((alias) => nameKey(alias) === key) || other.has(nameKey(item.machine.title)))
        return take(known.length === 1 ? known[0] : undefined)
    })
}

/** Item que já existia diante da nova versão dele. */
export function mergeItem(item: StructureItem, draft: StructureDraft): StructureItem {
    if (item.locked || item.status === "rejected") return item
    if (item.status === "approved") {
        // Os ids das frases mudam a cada geração, mas o texto igual não é novidade: `keepClauseIds` já os manteve.
        const update = newsOf(item.machine, draft.content)
        return { ...item, machine: withEstimates(item.machine, draft.content), update: update && { ...item.update, ...update }, alerts: item.alerts.filter((alert) => alert !== "gone") }
    }
    const changed = newsOf(item.machine, draft.content) !== null
    // A escolha do mestre entre homônimos fica; só o que ainda estava em aberto acompanha a nova leitura.
    const choice = item.target ? { target: item.target, options: item.options } : { target: draft.target, options: draft.options }
    return { ...item, ...choice, machine: draft.content, news: item.edit ? item.news || changed : false, alerts: draft.alerts }
}

/** Item que a nova leitura não trouxe mais; `null` = sai da proposta. */
export function missingItem(item: StructureItem): StructureItem | null {
    if (item.status === "rejected" || item.locked) return item
    if (item.status === "pending" && !item.edit) return null
    return item.alerts.includes("gone") ? item : { ...item, alerts: [...item.alerts, "gone"] }
}

/** Frases de marco com o mesmo texto mantêm o id, para que caminhos e edições não percam o alvo. */
export function keepClauses<T extends { id: string; text: string }>(old: readonly T[], next: readonly T[]): T[] {
    const left = [...old]
    return next.map((clause) => {
        const at = left.findIndex((other) => nameKey(other.text) === nameKey(clause.text))
        return at < 0 ? clause : { ...clause, id: left.splice(at, 1)[0]!.id }
    })
}
export function keepClauseIds<T extends StructureContent>(before: StructureContent, after: T): T {
    const keep = keepClauses
    return { ...after, conditions: keep(before.conditions, after.conditions), choices: keep(before.choices, after.choices), consequences: keep(before.consequences, after.consequences) }
}

/** A proposta inteira depois de uma nova rodada. `create` reserva o id definitivo do que é novo. */
export function mergeStructure(items: readonly StructureItem[], drafts: readonly StructureDraft[], create: (draft: StructureDraft) => string): StructureItem[] {
    const matches = matchDrafts(items, drafts)
    const seen = new Set(matches.flatMap((item) => (item ? [item.id] : [])))
    return [
        ...drafts.map((draft, i): StructureItem => {
            const item = matches[i]
            if (item) return mergeItem(item, { ...draft, content: keepClauseIds(item.machine, draft.content) })
            return { id: create(draft), kind: draft.kind, section: draft.section, machine: draft.content, edit: null, update: null, news: false, alerts: draft.alerts, status: "pending", locked: false, target: draft.target, options: draft.options }
        }),
        ...items.filter((item) => !seen.has(item.id)).flatMap((item) => missingItem(item) ?? []),
    ]
}
