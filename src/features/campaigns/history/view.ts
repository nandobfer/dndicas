import type { PlanContent } from "../plan/types"
import { orderSessions, placeSessions, readDate } from "./chronology"
import type { HistorySection } from "../world/links"
import { isOpen, type HistoryAlert, type HistoryCertainty, type HistoryKind } from "./constants"
import type { HistoryDto, HistoryItemDto, HistoryRecordDto } from "./dto"
import { targetItem } from "./identity"
import { effective, type HistoryItem } from "./types"

/** O que falta decidir e o que pode ser aprovado, igual na tela e no servidor (DND-145). Módulo puro. */
type Item = Pick<HistoryItem, "id" | "kind" | "status" | "certainty" | "machine" | "edit" | "target" | "choice" | "alerts"> & { applied: { uncertain: boolean; play?: { id: string } } | null }

/** Aprovado pelo mestre vale como confirmado, a não ser que ele tenha dito que não tem certeza. */
export const certaintyOf = ({ status, certainty, applied }: Pick<Item, "status" | "certainty" | "applied">): HistoryCertainty => (status === "approved" && !applied?.uncertain ? "confirmed" : certainty)

export const isUndecided = (item: Item) => (item.kind === "entity" || item.kind === "event") && item.target === null
/** Contradição sem resposta em que o item é um dos lados. */
export const conflictsOf = (item: Pick<Item, "id">, items: readonly Item[]) => items.filter((row) => row.kind === "contradiction" && row.status !== "rejected" && row.machine.sides?.some((side) => side.item === item.id))
/** Contradição já respondida em que o outro lado vale. Com um item só para os dois lados, a resposta fica escrita nele e ninguém perde. */
export function lostTo<T extends Item>(item: Pick<Item, "id">, items: readonly T[]): T | undefined {
    const alive = new Set(items.map((row) => row.id))
    return items.find(({ kind, status, choice, machine: { sides } }) => kind === "contradiction" && status !== "rejected" && (choice === "a" || choice === "b") && sides?.every((side) => side.item !== null && alive.has(side.item)) && sides[choice === "a" ? 1 : 0].item === item.id)
}
export const LOST = "Você respondeu que o outro lado desta contradição é que vale. Mude a resposta antes de trazer este de volta."
/** A sessão que o mestre escolheu responde o aviso sobre ela. */
export const alertsOf = ({ alerts, edit }: Pick<Item, "alerts" | "edit">): HistoryAlert[] => alerts.filter((alert) => (alert !== "session" && alert !== "lost-session") || edit?.session === undefined)
/** Os trechos citados são de sessões diferentes, ou a que o mestre escolheu saiu da proposta: ele escolhe uma, ou diz que fica sem sessão. */
export const needsSession = (item: Pick<Item, "kind" | "machine" | "alerts" | "edit">) => {
    const alerts = alertsOf(item)
    return item.kind === "event" && (alerts.includes("lost-session") || (item.machine.session === null && alerts.includes("session")))
}
export const mustBeUncertain = (item: Pick<Item, "id">, items: readonly Item[]) => conflictsOf(item, items).some((row) => row.choice === "unsure")

/** Pede uma resposta do mestre antes de entrar: é o que a aba "Decisões" mostra. */
export const needsAnswer = (item: Item) => isOpen(item.status) && (item.kind === "contradiction" ? item.choice === null : isUndecided(item) || needsSession(item) || (item.kind !== "next" && item.certainty === "unknown"))

/** Só o que tem fonte, está decidido e não contradiz nada entra junto com outros. */
export function isBatchable(item: Item, items: readonly Item[]) {
    if (!isOpen(item.status) || item.kind === "contradiction" || item.kind === "next") return false
    if (needsAnswer(item) || alertsOf(item).length || lostTo(item, items)) return false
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
        for (const before of [...(session && !needsSession(item) ? [session] : []), ...involved, ...(pointed ? [pointed] : [])]) add(before, false)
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

/* ------------------------------------------------------------------ tela */

export const HISTORY_SECTION_LABELS: Record<HistorySection, string> = { decisoes: "Decisões", sessoes: "Sessões", quem: "Quem é quem", ponto: "Ponto atual" }
/** Aba em que cada item mora. O que espera resposta aparece também em "Decisões". */
export const historySection = (kind: HistoryKind): HistorySection => (kind === "contradiction" ? "decisoes" : kind === "entity" ? "quem" : kind === "point" || kind === "next" ? "ponto" : "sessoes")

export const asks = (item: HistoryItemDto) => needsAnswer(item) || item.update !== null || (isOpen(item.status) && item.alerts.length > 0)

/** A entrada do diário em que o item vai escrever, ou já escreveu; `null`: nasce uma nova, ou o item não escreve no diário. */
export function entryOf(item: HistoryItemDto, { items, records }: Pick<HistoryDto, "items" | "records">): HistoryRecordDto | null {
    if (item.kind !== "entity" && item.kind !== "event") return null
    const pointed = targetItem(item.target)
    const other = pointed ? items.find((row) => row.id === pointed) : undefined
    const written = item.applied?.entry?.id ?? other?.applied?.entry?.id
    if (written) return records.find((row) => row.entry?.id === written) ?? null
    if (other) return entryOf(other, { items, records })
    return records.find((row) => row.id === item.target && row.entry) ?? null
}

export interface ApprovalPreview {
    /** O que entra, na ordem. */
    enters: HistoryItemDto[]
    /** O que entra junto porque os escolhidos dependem. */
    added: HistoryItemDto[]
    /** Entradas que alguém além do mestre já lê. */
    readers: { entry: string; title: string; mode: NonNullable<HistoryRecordDto["entry"]>["visibility"] }[]
    /** Revisões que o mestre viu, por entrada. */
    entries: Record<string, number>
    /** Aprovado mesmo assim, entra como não confirmado. */
    uncertain: HistoryItemDto[]
}
/** O que a aprovação vai gravar, com a mesma regra do servidor. `batch`: só o que tem fonte e não tem conflito. */
export function previewHistory(ids: readonly string[], dto: Pick<HistoryDto, "items" | "records">, batch: boolean): ApprovalPreview {
    const byId = new Map(dto.items.map((item) => [item.id, item]))
    const updates = ids.filter((id) => byId.get(id)?.update)
    const rest = ids.filter((id) => !updates.includes(id) && (!batch || isBatchable(byId.get(id)!, dto.items)))
    const enters = [...updates, ...withNeeded(rest, dto.items)].map((id) => byId.get(id)!).filter((item) => !batch || ids.includes(item.id) || isBatchable(item, dto.items))
    const touched = [...new Map(enters.flatMap((item) => {
        const record = entryOf(item, dto)
        return record?.entry ? [[record.entry.id, record] as const] : []
    })).values()]
    return {
        enters,
        added: enters.filter((item) => !ids.includes(item.id)),
        readers: touched.flatMap(({ title, entry }) => (entry && entry.visibility !== "master" ? [{ entry: entry.id, title, mode: entry.visibility }] : [])),
        entries: Object.fromEntries(touched.map(({ entry }) => [entry!.id, entry!.revision])),
        uncertain: enters.filter((item) => mustBeUncertain(item, dto.items)),
    }
}

/** Cada aprovação que ainda tem algo na campanha, da mais nova para a mais antiga. */
export function importsOf(items: readonly HistoryItemDto[]): { batch: string; at: number; items: HistoryItemDto[] }[] {
    const groups = new Map<string, HistoryItemDto[]>()
    for (const item of items) if (item.applied) groups.set(item.applied.batch, [...(groups.get(item.applied.batch) ?? []), item])
    return [...groups].map(([batch, rows]) => ({ batch, at: Math.max(...rows.map((row) => row.applied!.at)), items: rows })).sort((a, b) => b.at - a.at)
}
