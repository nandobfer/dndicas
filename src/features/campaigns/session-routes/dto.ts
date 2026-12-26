import type { JournalMentionDto } from "../journal/types"
import type { PrepTiming } from "../session-prep/timing"
import type { ClueAlternatives } from "./alternatives"
import type { EditableRoute, RouteKey } from "./constants"
import type { RouteClue, RouteIssue, RoutePlan, RouteSceneView } from "./types"

/** O que a tela recebe dos caminhos de uma sessão (DND-175). Só o mestre lê. */

export interface RouteRunDto {
    operation: string | null
    /** A IA está preparando o caminho inteiro, ou as saídas de uma pista. */
    running: "route" | "clue" | null
    clueId: string | null
    failure: { text: string; clueId: string | null } | null
    options: { clueId: string; rows: RouteClue[] } | null
    shortened: boolean
}
/** Um recurso da mesa que a cena já usa. */
export interface RouteLink {
    id: string
    name: string
}
export interface RouteDto {
    key: RouteKey
    /** Já há algo proposto ou montado. O Planejado sempre tem. */
    started: boolean
    /** Quanto deve durar; nulo, o mestre ainda não disse. */
    target: number | null
    timing: PrepTiming
    scenes: RouteSceneView[]
    issues: RouteIssue[]
    /** Para cada pista perdida ou que ficou com uma forma só. */
    alternatives: Record<string, ClueAlternatives>
    /** Nulo no Planejado. */
    run: RouteRunDto | null
}
export interface SessionRoutesDto {
    campaignId: string
    canEdit: boolean
    revision: number
    session: { id: string; title: string }
    /** Por que não dá para escolher agora; nulo, dá. */
    closed: string | null
    ai: { available: boolean; reason: string | null }
    /** Duração da noite no roteiro. */
    minutes: number | null
    chosen: RouteKey
    /** O caminho em uso foi ajustado depois de escolhido, e o ajuste ainda não vale. */
    stale: boolean
    /** Por que o caminho em uso não serve mais para o roteiro de agora. Enquanto não é nulo, a partida não começa. */
    blocked: string | null
    routes: RouteDto[]
    /** O que cada cena já usa: quem participa, a cena da mesa e a imagem. Um caminho usa os mesmos registros. */
    links: Record<string, { people: string[]; map: RouteLink | null; image: RouteLink | null }>
    entries: JournalMentionDto[]
    maps: RouteLink[]
    images: RouteLink[]
}
export interface RouteEstimateDto {
    route: EditableRoute
    calls: number
    /** Nulo: o preço do modelo não é conhecido. */
    usd: number | null
}

/** O caminho em uso, como a lista de sessões, o roteiro, a linha do tempo e a Conferência o citam. */
export interface RouteBrief {
    key: RouteKey
    /** Quanto a noite dura nele. */
    target: number | null
    scenes: Pick<RouteSceneView, "id" | "mode" | "out" | "minutes">[]
}
/** O caminho em que a partida começou, com o que o Escudo mostra de cada cena. */
export interface PlayRouteDto {
    key: RouteKey
    target: number | null
    scenes: RouteSceneView[]
    /** O mestre adaptou o restante durante a partida (DND-178). */
    adapted?: true
}

export const planStarted = (plan: RoutePlan | undefined) => !!plan && (plan.scenes.length > 0 || plan.extras.length > 0 || plan.clues.length > 0)
