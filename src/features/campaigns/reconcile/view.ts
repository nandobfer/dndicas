import { PLAN_LIMITS } from "../plan/constants"
import { PREP_LIMITS } from "../session-prep/constants"
import { RECONCILE_LIMITS, type TargetKind } from "./constants"
import type { ReconcileApplicationDto, ReconcileDto, ReconcileTargetDto, ResourceKind } from "./dto"
import { relatedTo } from "./related"
import { inScope } from "./scope"

/** Regras da tela de ajustes (DND-134). Módulo puro. */

/** Em que pé está um item: `ready` tem proposta para aceitar; `conflict` mudou depois dela; `outdated` tem uma proposta sobre fatos que mudaram. */
export type CardState = "held" | "missing" | "outdated" | "conflict" | "accepted" | "rejected" | "none" | "keep" | "ready"
export function cardState({ hold, item }: Pick<ReconcileTargetDto, "hold" | "item">): CardState {
    if (hold) return "held"
    if (!item) return "missing"
    if (item.outdated) return "outdated"
    if (item.clashes.length) return "conflict"
    if (item.state === "accepted" || item.state === "rejected") return item.state
    return item.action === "adapt" || item.action === "archive" ? "ready" : item.action
}
export const CARD_STATE_LABELS: Record<CardState, string> = {
    held: "Não muda agora",
    missing: "Ainda sem proposta",
    outdated: "A história mudou desde a proposta",
    conflict: "Mudou depois da proposta",
    accepted: "Aceito, falta aplicar",
    rejected: "Proposta rejeitada",
    none: "A IA não trouxe uma proposta",
    keep: "A IA sugere manter",
    ready: "Para conferir",
}

/** O texto do mestre nunca entra no aceite em lote. */
export const batchable = (row: ReconcileTargetDto) => cardState(row) === "ready" && !row.mine
export const waitsProposal = (row: ReconcileTargetDto) => ["missing", "outdated"].includes(cardState(row))
export const accepted = (rows: readonly ReconcileTargetDto[]) => rows.filter((row) => cardState(row) === "accepted")

export interface PlaceGroup {
    place: ReconcileDto["places"][number]
    rows: ReconcileTargetDto[]
}
/** Os itens do escopo por sessão ou capítulo, na ordem do plano, e quantos ficaram de fora dele. */
export function groupsOf({ places, targets }: Pick<ReconcileDto, "places" | "targets">, scope: ReadonlySet<string>): { groups: PlaceGroup[]; outside: { id: string; title: string; count: number }[] } {
    const inside = Map.groupBy(targets.filter((row) => inScope(scope, row)), (row) => row.placeId)
    const left = Map.groupBy(targets.filter((row) => !row.hold && !inScope(scope, row)), (row) => row.placeId)
    return {
        groups: places.flatMap((place) => (inside.has(place.id) ? [{ place, rows: inside.get(place.id)! }] : [])),
        outside: places.flatMap((place) => (left.has(place.id) ? [{ id: place.id, title: place.title, count: left.get(place.id)!.length }] : [])),
    }
}

/** Cenas de um lugar com algo a revisar: cada uma também pode ser o escopo. */
export function scenesOf(targets: readonly ReconcileTargetDto[], placeId: string): { id: string; title: string; count: number }[] {
    const rows = Map.groupBy(targets.filter((row) => row.placeId === placeId && row.sceneId && !row.hold), (row) => row.sceneId!)
    return [...rows].map(([id, own]) => ({ id, title: own[0]!.scene ?? "", count: own.length }))
}
/** O lugar inteiro já inclui as cenas dele. */
export function withPlaces(scope: ReadonlySet<string>, targets: readonly ReconcileTargetDto[], ids: readonly string[]): Set<string> {
    const covered = new Set(targets.flatMap((row) => (row.sceneId && ids.includes(row.placeId) ? [row.sceneId] : [])))
    return new Set([...[...scope].filter((id) => !covered.has(id)), ...ids])
}
/** Uma cena por lugar: escolher outra troca a de antes e deixa de fora o resto dele. O que se escolheu em outros lugares continua. */
export function toggleScene(scope: ReadonlySet<string>, { places, targets }: Pick<ReconcileDto, "places" | "targets">, placeId: string, sceneId: string): Set<string> {
    const own = new Set([placeId, ...(places.find((row) => row.id === placeId)?.scenes ?? []).map((row) => row.id), ...targets.flatMap((row) => (row.placeId === placeId && row.sceneId ? [row.sceneId] : []))])
    const next = new Set([...scope].filter((id) => !own.has(id)))
    return scope.has(sceneId) ? next : next.add(sceneId)
}

/** O que continua pendente e tem ligação com a última aplicação que vale. */
export function leftBehind({ applications, targets }: Pick<ReconcileDto, "applications" | "targets">) {
    const last = applications.find((row) => row.kind === "apply")
    if (!last || last.undone) return []
    const byId = new Map(targets.map((row) => [row.id, row]))
    return relatedTo(last.marks, targets.filter((row) => !row.hold)).map((row) => ({ ...row, target: byId.get(row.id)! }))
}

/** "2 textos adaptados · 1 cena guardada". */
export function changesText(changes: ReconcileApplicationDto["changes"]): string {
    const count = (...types: string[]) => changes.filter((row) => types.includes(row.type)).length
    const said = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : [])
    return [...said(count("text"), "item adaptado", "itens adaptados"), ...said(count("archived", "removed"), "item arquivado", "itens arquivados"), ...said(count("settled"), "item mantido", "itens mantidos"), ...said(count("added"), "item reaproveitado", "itens reaproveitados")].join(" · ")
}

export const RESOURCE_LABELS: Record<ResourceKind, string> = { map: "Mapa", image: "Imagem", cast: "Elenco", encounter: "Encontro" }

/** Uma linha só, sem o editor de texto. */
export const isShort = (key: string) => key === "title" || key.startsWith("role:")
export function fieldLimit(kind: TargetKind, key: string): number {
    if (isShort(key)) return PLAN_LIMITS.title
    if (kind === "script") return key === "text" ? PREP_LIMITS.text : key.includes(":") ? PREP_LIMITS.row : PREP_LIMITS.field
    if (kind === "brief") return key === "text" ? PLAN_LIMITS.block : PLAN_LIMITS.way
    return PLAN_LIMITS.text
}
export const canSelect = (row: ReconcileTargetDto) => !row.hold
export const BATCH = RECONCILE_LIMITS.items
