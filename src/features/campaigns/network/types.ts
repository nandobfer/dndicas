import type { JournalEntryKind, JournalEntryStatus, JournalVisibilityMode } from "../journal/constants"
import type { RelationType } from "../journal/relations"
import type { PlayWhen } from "../play/when"

/** Rede de relacionamentos (DND-139): o grafo que o leitor pode ver, já filtrado pelo servidor. O que falta nunca é anunciado. */

/** Uma entrada do diário. Apelido não cria outro nó. */
export interface NetworkNodeDto {
    id: string
    kind: JournalEntryKind
    title: string
    aliases: string[]
    /** Numa sessão passada, a daquela época; sem época, `null`. */
    status: JournalEntryStatus | null
    portraitUrl: string | null
    /** Só para o mestre. */
    master?: {
        revision: number
        visibility: { mode: JournalVisibilityMode; memberIds: string[] }
        /** Outras entradas com o mesmo nome ou apelido: talvez a mesma pessoa. Nada é juntado sozinho. */
        twins: string[]
    }
}

/** Quando a ligação começou ou terminou, com o link da sessão. */
export interface NetworkMomentDto {
    session: string
    link: string
}

/** Campos da ficha que viram ligação, só para leitura. */
export const NETWORK_DETAILS = ["holder", "location"] as const
export type NetworkDetail = (typeof NETWORK_DETAILS)[number]
export const NETWORK_DETAIL_LABELS: Record<NetworkDetail, string> = { holder: "Com quem está", location: "Local" }

export interface NetworkLinkDto {
    /** `<origem>:<chave>`, único no grafo. */
    id: string
    /** Identidade dentro da entrada de origem. */
    key: string
    from: string
    to: string
    type: RelationType | null
    /** Veio de um campo da ficha: muda no editor da entrada. */
    detail: NetworkDetail | null
    mutual: boolean
    label: string
    context: string
    doubtful: boolean
    ended: boolean
    /** `null`: não registrado ou, para o jogador, também o que ele não conhece. */
    since: NetworkMomentDto | null
    until: NetworkMomentDto | null
    /** Só para o mestre: os jogadores não recebem esta ligação. */
    hidden?: true
}

/** Uma sessão que o leitor conhece, da mais antiga à mais nova. */
export interface NetworkSessionDto {
    id: string
    startedAt: number
    when?: PlayWhen
    /** Vem do plano: só para o mestre. */
    title?: string
}

export interface NetworkDto {
    canEdit: boolean
    /** A sessão mostrada; `null` = hoje. */
    at: string | null
    nodes: NetworkNodeDto[]
    links: NetworkLinkDto[]
    sessions: NetworkSessionDto[]
}

export interface NetworkSavedDto {
    /** A ligação criada ou alterada; `null` quando saiu. */
    link: string | null
    revision: number
}
