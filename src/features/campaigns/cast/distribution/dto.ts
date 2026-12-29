import type { Grid } from "../../maps/schema"
import type { Point } from "../../maps/geometry"
import type { AnalysisState, Note, Presence, Reason, Situation } from "./constants"

/** O que a aba "Nas cenas" recebe (DND-157), só o mestre. Montado campo a campo no servidor. */

export interface OccurrenceDto {
    key: string
    castId: string
    name: string
    npcId: string | null
    image: string | null
    /** Cena do roteiro; nula, a sessão inteira. */
    placeId: string | null
    /** Cena da mesa. */
    sceneId: string | null
    situation: Situation
    reason: Reason | null
    notes: Note[]
    decision: "in" | "out" | null
    /** Está num encontro: é ele que decide a posição marcada e quando aparece. */
    encounter: boolean
    /** A posição do token foi marcada no encontro e só muda por lá, mesmo quando esta linha é de outra cena do roteiro. */
    pinned: boolean
    proposal: { presence: Presence; reason: string; sure: boolean } | null
    /** Tokens dele que ficaram num mapa anterior: você os ajustou ou publicou, ou o mapa está aberto na mesa. */
    left: { sceneId: string; live: boolean }[]
    token: { id: string; position: Point; side: number; hidden: boolean; live: boolean } | null
}
export interface AnalysisDto {
    state: AnalysisState
    failure: string | null
    /** A cena mudou depois da análise. */
    stale: boolean
    reused: boolean
    /** Quantos a IA deixou sem resposta: calcular de novo pede só estes. */
    missing: number
    /** Custo registrado; nulo, sem registro ou sem preço conhecido. */
    usd: number | null
}
export interface DistributionSceneDto {
    id: string
    name: string
    image: string
    thumbnail?: string
    width: number
    height: number
    grid: Grid
    live: boolean
    /** Por que a distribuição sozinha não mexe nela. */
    blocked: Extract<Reason, "open" | "playing" | "played"> | null
    /** Tem planta salva: as salas e os objetos são conhecidos. */
    planned: boolean
    /** Outros tokens do mapa, para não pôr ninguém em cima. */
    others: { id: string; name: string; position: Point; side: number }[]
    /** Quantos a IA pode posicionar agora. */
    eligible: number
    analysis: AnalysisDto | null
}
export interface DistributionDto {
    campaignId: string
    sessionId: string
    canEdit: boolean
    /** Distribuição ou análise em segundo plano. */
    busy: boolean
    failed: boolean
    ai: { available: boolean; reason: string | null; model: string | null; /** Última escolha ao preparar o elenco. */ wanted: boolean }
    places: { id: string; title: string; sceneId: string | null }[]
    scenes: DistributionSceneDto[]
    occurrences: OccurrenceDto[]
}
export interface PlacementEstimateDto {
    model: string | null
    scenes: { sceneId: string; name: string; people: number; /** Impressão do pedido estimado: volta ao confirmar. */ quote: string; /** A resposta já foi paga. */ reused: boolean; usd: number | null }[]
    /** Nulo: algum pedido não tem preço conhecido. */
    usd: number | null
}
