import type { PlanContent } from "../plan/types"
import { orderSessions, placeSessions, readDate } from "./chronology"
import { isOpen, type HistoryCertainty, type HistoryKind } from "./constants"
import { targetItem } from "./identity"
import { effective, type HistoryItem } from "./types"

/** O que falta decidir e o que pode ser aprovado, igual na tela e no servidor (DND-145). Módulo puro. */
type Item = Pick<HistoryItem, "id" | "kind" | "status" | "certainty" | "machine" | "edit" | "target" | "choice" | "alerts"> & { applied: { uncertain: boolean; play?: { id: string } } | null }

/** Aprovado pelo mestre vale como confirmado, a não ser que ele tenha dito que não tem certeza. */
export const certaintyOf = ({ status, certainty, applied }: Pick<Item, "status" | "certainty" | "applied">): HistoryCertainty => (status === "approved" && !applied?.uncertain ? "confirmed" : certainty)

export const isUndecided = (item: Item) => (item.kind === "entity" || item.kind === "event") && item.target === null
/** Contradição sem resposta em que o item é um dos lados. */
export const conflictsOf = (item: Pick<Item, "id">, items: readonly Item[]) => items.filter((row) => row.kind === "contradiction" && row.status !== "rejected" && row.machine.sides?.some((side) => side.item === item.id))
export const mustBeUncertain = (item: Pick<Item, "id">, items: readonly Item[]) => conflictsOf(item, items).some((row) => row.choice === "unsure")

/** Pede uma resposta do mestre antes de entrar: é o que a aba "Decisões" mostra. */
export const needsAnswer = (item: Item) => isOpen(item.status) && (item.kind === "contradiction" ? item.choice === null : isUndecided(item) || (item.kind !== "next" && item.certainty === "unknown"))

/** Só o que tem fonte, está decidido e não contradiz nada entra junto com outros. */
export function isBatchable(item: Item, items: readonly Item[]) {
    if (!isOpen(item.status) || item.kind === "contradiction" || item.kind === "next") return false
    if (needsAnswer(item) || item.alerts.length) return false
    if (conflictsOf(item, items).some((row) => row.choice === null)) return false
    const byId = new Map(items.map((row) => [row.id, row]))
    return effective(item).involved.every((id) => {
        const who = byId.get(id)
        return !who || who.target !== null || !isOpen(who.status)
    })
}

/** O que precisa entrar antes: a sessão do acontecimento e quem ele cita. O que ainda está em dúvida não entra junto. */
export function withNeeded(ids: readonly string[], items: readonly Item[]): string[] {
    const byId = new Map(items.map((item) => [item.id, item]))
    const all = new Set<string>()
    const add = (id: string, asked: boolean) => {
        const item = byId.get(id)
        if (!item || all.has(id) || !isOpen(item.status)) return
        if (!asked && (isUndecided(item) || (item.kind === "entity" && item.certainty === "unknown"))) return
        const { session, involved } = effective(item)
        const pointed = targetItem(item.target)
        for (const before of [...(session ? [session] : []), ...involved, ...(pointed ? [pointed] : [])]) add(before, false)
        all.add(id)
    }
    for (const id of ids) add(id, true)
    const rank: Record<HistoryKind, number> = { session: 0, entity: 1, event: 2, contradiction: 3, point: 4, next: 5 }
    const order = [...all].map((id) => byId.get(id)!)
    // Quem é outro nome de alguém vem depois de quem ele é.
    return order.sort((a, b) => rank[a.kind] - rank[b.kind] || Number(targetItem(a.target) !== null) - Number(targetItem(b.target) !== null) || effective(a).order - effective(b).order).map((item) => item.id)
}

export interface SessionPlace {
    id: string
    at: number
    off: boolean
}
/** As sessões na ordem em que aconteceram, com o instante usado só para ordenar. */
export function sessionPlaces(items: readonly Item[], now: number, played: ReadonlyMap<string, number> = new Map()): SessionPlace[] {
    const rows = items
        .filter((item) => item.kind === "session" && item.status !== "rejected")
        .map((item) => {
            const { order, at, when, play } = effective(item)
            const known = played.get(item.applied?.play?.id ?? play ?? "")
            return { id: item.id, order, at: known ?? at, fixed: known !== undefined || when?.precision === "day", slack: when?.precision === "approximate" ? readDate(when.text, now).slack : 0 }
        })
        .sort((a, b) => a.order - b.order)
    const sorted = orderSessions(rows)
    return placeSessions(sorted, now).map(({ at, off }, i) => ({ id: sorted[i]!.id, at, off }))
}

/** A sessão do plano que vem depois do ponto atual e ainda não aconteceu. */
export function nextPlanned({ nodes, currentNodeId }: Pick<PlanContent, "nodes" | "currentNodeId">, sequence: readonly { id: string; kind: string; parentId: string | null }[], lived: ReadonlySet<string>): string | null {
    const alive = (id: string) => {
        const entry = nodes.find((node) => node.id === id)?.entryId
        return !entry || !lived.has(entry)
    }
    const at = currentNodeId ? sequence.findIndex((node) => node.id === currentNodeId) : -1
    const rest = sequence.slice(Math.max(0, at)).filter((node) => node.kind === "session" && alive(node.id))
    return (rest.find((node) => node.id !== currentNodeId) ?? rest[0])?.id ?? null
}
