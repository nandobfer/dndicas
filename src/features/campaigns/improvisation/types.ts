import type { Rating } from "../encounters/constants"
import type { JournalEntryKind } from "../journal/constants"
import type { ImprovisationKind, ImprovisationStatus } from "./constants"
import type { ImprovisationContent, ImprovisationDestination, ImprovisationPlace } from "./schema"

/** Improvisos do mestre (DND-144). Nada daqui chega aos jogadores. */

/** O que a incorporação deixou gravado; repetir o pedido devolve o mesmo. */
export interface ImprovisationResult {
    destination: ImprovisationDestination
    /** Registro do improviso e a entrada do diário em que ele ficou. */
    entries: { recordId: string; entryId: string; created: boolean }[]
    sceneId: string | null
    /** `updated`: a partida já usa o roteiro novo; `pending`: havia outras mudanças e o mestre decide; `limit`: a partida trocou de roteiro vezes demais. */
    play: "none" | "updated" | "pending" | "limit"
}

/** Estimativa pelas criaturas do catálogo e pelos níveis do grupo. */
export interface EncounterEstimate {
    blockId: string
    /** Nulo: falta nível ou grupo. */
    rating: Rating | null
    xp: number
    enemies: number
    heroes: number
    /** Participantes sem criatura do catálogo: não entram na conta. */
    unknown: string[]
}

export interface ImprovisationMatch {
    recordId: string
    /** Entrada com o mesmo nome: vale se o mestre não disser outra coisa. */
    suggested: string | null
    options: { entryId: string; title: string; kind: JournalEntryKind }[]
}

export interface ImprovisationDto {
    id: string
    campaignId: string
    kind: ImprovisationKind
    status: ImprovisationStatus
    revision: number
    canEdit: boolean
    place: (ImprovisationPlace & { sessionTitle: string; sceneTitle: string | null; /** A cena ainda aceita mudanças. */ open: boolean }) | null
    content: ImprovisationContent
    /** Título e tipo de cada entrada do diário citada; ausente, ela não existe mais. */
    names: Record<string, { title: string; kind: JournalEntryKind }>
    estimates: EncounterEstimate[]
    result: ImprovisationResult | null
    createdAt: string
    updatedAt: string
}
/** O que a janela de incorporar precisa para o mestre decidir. */
export interface ImprovisationPreviewDto {
    revision: number
    matches: ImprovisationMatch[]
    /** Sessões em aberto e as cenas que ainda aceitam mudanças. */
    sessions: { id: string; title: string; scenes: { id: string; title: string }[] }[]
    /** Sessão da partida em andamento. */
    playing: string | null
}
export interface ImprovisationsDto {
    campaignId: string
    canEdit: boolean
    items: ImprovisationDto[]
}
