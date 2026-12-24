import { isAnalysing, type Situation } from "./constants"
import type { DistributionDto, DistributionSceneDto, OccurrenceDto } from "./dto"

/** Como a aba "Nas cenas" lê a distribuição (DND-157). Módulo puro. */
export const GROUPS = ["all", "in", "waiting", "review", "out"] as const
export type Group = (typeof GROUPS)[number]
export const GROUP_LABELS: Record<Group, string> = { all: "Todos", in: "Em cena", waiting: "Aguardando", review: "Para revisar", out: "Fora" }
const GROUP_OF: Record<Situation, Exclude<Group, "all">> = { placed: "in", present: "in", "waiting-map": "waiting", "waiting-sheet": "waiting", review: "review", out: "out", ambience: "out" }
export const groupOf = (row: Pick<OccurrenceDto, "situation">) => GROUP_OF[row.situation]
/** Duas cenas do roteiro no mesmo mapa usam um token só, e ele conta uma vez. */
const unique = (rows: readonly OccurrenceDto[]) => new Set(rows.map((row) => row.token?.id ?? row.key)).size
export const countBy = (rows: readonly OccurrenceDto[], group: Group) => unique(group === "all" ? rows : rows.filter((row) => groupOf(row) === group))

const PARTS: readonly { has: readonly Situation[]; one: string; many: string }[] = [
    { has: ["placed", "present"], one: "em cena", many: "em cena" },
    { has: ["waiting-map"], one: "aguarda mapa", many: "aguardam mapa" },
    { has: ["waiting-sheet"], one: "aguarda ficha", many: "aguardam ficha" },
    { has: ["review"], one: "para revisar", many: "para revisar" },
    { has: ["out", "ambience"], one: "fora", many: "fora" },
]
export const summaryText = (rows: readonly OccurrenceDto[]) =>
    PARTS.flatMap(({ has, one, many }) => {
        const n = unique(rows.filter((row) => has.includes(row.situation)))
        return n ? [`${n} ${n === 1 ? one : many}`] : []
    }).join(" · ")

/** Quem os jogadores verão quando a cena for publicada. Quem é de um encontro só aparece quando ele começa. */
export const shownOnPublish = (rows: readonly OccurrenceDto[]) => [...new Map(rows.flatMap((row) => (row.token && !row.token.hidden && !row.token.live && !row.encounter ? [[row.token.id, row.name] as const] : []))).values()]

export interface SceneGroup {
    id: string
    title: string
    /** Cenas do roteiro que usam este mapa. */
    places: string[]
    /** Título de cada cena do roteiro, pelo id. */
    titles: Record<string, string>
    scene: DistributionSceneDto | null
    rows: OccurrenceDto[]
}
/** Um cartão por mapa, na ordem do roteiro; as cenas ainda sem mapa e o que é da sessão inteira têm o próprio. */
export function sceneGroups({ places, scenes, occurrences }: Pick<DistributionDto, "places" | "scenes" | "occurrences">): SceneGroup[] {
    const groups = new Map<string, SceneGroup>()
    const order = [...places.map((place) => place.id), null]
    for (const row of [...occurrences].sort((a, b) => order.indexOf(a.placeId) - order.indexOf(b.placeId))) {
        const place = places.find((item) => item.id === row.placeId)
        const scene = scenes.find((item) => item.id === row.sceneId) ?? null
        const id = scene?.id ?? place?.id ?? "session"
        const group = groups.get(id) ?? { id, title: scene?.name ?? place?.title ?? "Sem cena no roteiro", places: [], titles: {}, scene, rows: [] }
        if (scene && place && !(place.id in group.titles)) {
            group.titles[place.id] = place.title
            group.places.push(place.title)
        }
        group.rows.push(row)
        groups.set(id, group)
    }
    return [...groups.values()]
}

export type RowAction = "in" | "out" | "auto" | "hide" | "show"
/** O que o mestre pode fazer com este participante nesta cena. */
export function rowActions(row: OccurrenceDto, scene: Pick<DistributionSceneDto, "blocked"> | null): RowAction[] {
    if (scene?.blocked === "playing" || scene?.blocked === "played" || row.token?.live || row.reason === "conflict" || row.reason === "choice") return []
    const out: RowAction[] = []
    if (row.token) {
        if (row.reason === "unsure") out.push("in")
        if (!row.encounter) out.push(row.token.hidden ? "show" : "hide")
        out.push("out")
    } else if (row.situation === "out") out.push("in")
    else out.push("out")
    if (row.decision || row.notes.includes("adjusted") || row.reason === "removed") out.push("auto")
    return out
}
/** A IA tem quem posicionar nesta cena, e nenhum pedido dela está em curso. */
export const canAnalyse = (scene: DistributionSceneDto | null): boolean => !!scene && scene.eligible > 0 && scene.blocked !== "playing" && scene.blocked !== "played" && !isAnalysing(scene.analysis?.state)
/** Tokens que mudam de lugar por aqui. A regra é do token, e não da linha: a lista e o mapa respondem o mesmo por ele. */
export function movableTokens(rows: readonly OccurrenceDto[], scene: Pick<DistributionSceneDto, "blocked"> | null): Set<string> {
    const free = new Map<string, boolean>()
    for (const row of rows) if (row.token) free.set(row.token.id, (free.get(row.token.id) ?? true) && !row.pinned && rowActions(row, scene).length > 0)
    return new Set([...free].flatMap(([id, ok]) => (ok ? [id] : [])))
}
