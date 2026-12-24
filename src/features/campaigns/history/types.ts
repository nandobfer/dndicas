import type { Contribution } from "../analysis/contribution"
import { nameKey } from "../journal/aliases"
import type { PlayWhen } from "../play/when"
import type { SourceRef } from "../structure/types"
import type { HistoryAlert, HistoryCertainty, HistoryChoice, HistoryEntity, HistoryKind, HistoryStatus } from "./constants"

/** De onde um trecho veio: um material, uma entrada do diário, uma partida, uma sessão analisada ou uma nota, sempre com a citação conferida. */
export type HistorySource = ({ kind: "material" } & SourceRef) | { kind: "entry" | "play" | "analysis" | "note"; id: string; quote: string }

export const sourceId = (source: HistorySource) => (source.kind === "material" ? source.materialId : source.id)
/** A versão e a posição ficam de fora: o mesmo trecho numa versão nova do material continua sendo o mesmo. */
export const historySourceKey = (source: HistorySource) => `${source.kind}:${sourceId(source)}:${nameKey(source.quote)}`

export interface HistorySide {
    /** Item da proposta que conta este lado. */
    item: string | null
    text: string
    sources: HistorySource[]
    /** Como em `HistoryContent`. */
    notes?: string[]
}

/** Cada tipo usa só os campos que fazem sentido para ele; os demais ficam vazios. */
export interface HistoryContent {
    title: string
    text: string
    /** Por que foi proposto assim: a dedução, a contradição ou o que mudou. */
    reason: string
    /** Posição entre as sessões, ou entre os acontecimentos da mesma sessão. */
    order: number
    /** Sessão: a data como a fonte diz, e o instante lido dela (`null`: nenhum). */
    when: PlayWhen | null
    at: number | null
    /** Sessão que a campanha já tinha: a partida. */
    play: string | null
    /** Acontecimento: item da sessão em que ocorreu. */
    session: string | null
    /** Acontecimento: itens de "Quem é quem". */
    involved: string[]
    /** Item do plano a que a sessão, o acontecimento ou o ponto atual corresponde. */
    node: string | null
    /** "Quem é quem": o tipo da entrada. */
    entity: HistoryEntity | null
    /** Diferença em relação ao livro ou ao plano. */
    book: { reason: string; sources: HistorySource[] } | null
    sides: [HistorySide, HistorySide] | null
    /** Pontas soltas. */
    loose: string[]
    /** Próxima preparação: até três capítulos em linhas gerais e uma sessão. */
    chapters: { title: string; text: string }[]
    next: { title: string; text: string } | null
    /** Notas de onde o texto saiu, mesmo quando a citação não foi achada nelas. Só o servidor usa: não vai para a tela. */
    notes?: string[]
    /** Acontecimento: notas sem as quais ele não teria sido ligado a esta partida, que já existia. Também só do servidor. */
    sessionNotes?: string[]
}
export const EMPTY_CONTENT: HistoryContent = { title: "", text: "", reason: "", order: 0, when: null, at: null, play: null, session: null, involved: [], node: null, entity: null, book: null, sides: null, loose: [], chapters: [], next: null }

type Swap<T> = { before: T; after: T }
/** O que a aprovação gravou, para retirar só isso. */
export interface HistoryApplied {
    at: number
    /** Uma aprovação inteira: "Desfazer importação" retira todas as que têm a mesma. */
    batch: string
    uncertain: boolean
    entry?: { id: string; made: Contribution; /** A entrada nasceu daqui. */ created: boolean; /** Revisão que a aprovação deixou: igual à de agora, ninguém mexeu depois. */ revision: number }
    play?: { id: string; revision: number }
    /** Item do plano ligado ao acontecimento. */
    node?: { id: string } & Swap<string | null>
    current?: Swap<string | null>
    state?: { situation: Swap<string>; pendingDecision: Swap<string> }
    /** Itens acrescentados ao plano. */
    added?: string[]
}

export interface HistoryItem {
    id: string
    kind: HistoryKind
    /** Identidade estável entre rodadas, junto das fontes citadas. */
    fingerprint: string
    status: HistoryStatus
    certainty: HistoryCertainty
    /** Conteúdo proposto, nunca reescrito pelo mestre. */
    machine: HistoryContent
    edit: Partial<HistoryContent> | null
    sources: HistorySource[]
    /** A quem ou a que entrada se refere: `new`, `entry:…`, `npc:…`, `character:…` ou `item:…` (outro item desta proposta). `null`: o mestre decide. */
    target: string | null
    options: string[]
    /** O mestre escolheu: uma nova rodada não troca. */
    chosen: boolean
    choice: HistoryChoice | null
    alerts: HistoryAlert[]
    /** As fontes mudaram depois da aprovação. */
    update: { machine: HistoryContent; sources: HistorySource[] } | null
    applied: HistoryApplied | null
    revision: number
}
export const effective = ({ machine, edit }: Pick<HistoryItem, "machine" | "edit">): HistoryContent => ({ ...machine, ...edit })

/** Ainda sem id: as referências a outros itens usam a chave da rodada (`key`). */
export type HistoryDraft = Pick<HistoryItem, "kind" | "fingerprint" | "certainty" | "machine" | "sources" | "target" | "options" | "alerts"> & { key: string; known?: boolean }
