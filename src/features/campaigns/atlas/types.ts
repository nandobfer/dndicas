import type { JournalEntryKind, JournalVisibilityMode } from "../journal/constants"
import type { JournalMentionDto, JournalPreviewDto } from "../journal/types"
import type { Exposure } from "../scene-prep/constants"
import type { AssemblyStage } from "./assembly-schema"
import type { AtlasLevel, JourneyKind, MarkShape } from "./constants"
import type { AtlasPoint, JourneyStop, JourneyTrace } from "./schema"

/** DTOs do atlas (DND-140). Tudo em `master` só vai para o dono da campanha; o jogador não recebe sinal do que falta. */
interface Visibility {
    mode: JournalVisibilityMode
    memberIds: string[]
}

/** `none`: nenhuma escolhida. As demais vêm da marca da imagem; só `players` chega aos jogadores. */
export type PlayerImage = "none" | "unchecked" | Exposure

export interface AtlasPlaceDto {
    id: string
    entryId: string
    /** O ancestral visível mais próximo. */
    parentId: string | null
    level: AtlasLevel | null
    title: string
    /** O leitor tem uma imagem deste lugar. */
    hasMap: boolean
    master?: {
        revision: number
        visibility: Visibility
        /** A entrada do diário não existe mais. */
        missing: boolean
        /** O lugar está liberado, mas a entrada do diário não. */
        entryHidden: boolean
        map: { id: string; versionId: string; name: string; archived: boolean } | null
        playerVersionId: string | null
        playerImage: PlayerImage
        marks: number
        /** Trechos de viagens desenhados à mão no mapa dele. */
        traces: number
        scenes: number
    }
}

export interface AtlasStopDto {
    id: string
    entryId: string
    title: string
}

export interface AtlasJourneyDto {
    id: string
    kind: JourneyKind
    name: string
    color: string
    stops: AtlasStopDto[]
    master?: { revision: number; visibility: Visibility; stops: JourneyStop[]; traces: JourneyTrace[]; dismissed: string[] }
}

export interface AtlasDto {
    canEdit: boolean
    /** Em ordem: cada lugar vem depois de quem o contém, e os irmãos na ordem do mestre. */
    places: AtlasPlaceDto[]
    journeys: AtlasJourneyDto[]
}

export interface AtlasMarkDto {
    id: string
    shape: MarkShape
    points: AtlasPoint[]
    color: string
    title: string
    entryId: string | null
    kind: JournalEntryKind | null
    master?: { revision: number; visibility: Visibility; label: string; missing: boolean; entryHidden: boolean; /** O lugar deste item está oculto para alguém que o receberia. */ placeHidden: boolean }
}

export interface AtlasRouteDto {
    journeyId: string
    stops: { point: AtlasPoint; /** Números das paradas reunidas neste ponto. */ numbers: number[]; titles: string[] }[]
    /** Só os trechos entre paradas vizinhas na viagem: onde falta uma, a linha se interrompe. */
    lines: AtlasPoint[][]
}

export interface AtlasMapDto {
    placeId: string
    image: { width: number; height: number; /** Muda quando a imagem do leitor muda. */ key: string } | null
    marks: AtlasMarkDto[]
    routes: AtlasRouteDto[]
}

export interface AtlasSceneDto {
    id: string
    name: string
    revision: number
    thumbnailUrl: string
    /** `atlas`: ligada pelo mestre ao lugar. `plan`: uma cena do roteiro que envolve o lugar. */
    from: "atlas" | "plan"
    /** Só a montagem da IA diz que a cena do roteiro se passa aqui. */
    guess?: boolean
}

export interface AtlasCardDto extends JournalPreviewDto {
    /** O lugar no atlas, se o leitor o vê. */
    placeId: string | null
    npcs: (JournalMentionDto & { role: string })[]
    quests: JournalMentionDto[]
    events: JournalMentionDto[]
    master?: {
        scenes: AtlasSceneDto[]
        /** Cenas do roteiro que se passam aqui e ainda não têm uma cena na mesa. `guess`: quem diz é a montagem da IA. */
        planned: { id: string; title: string; guess: boolean }[]
        /** O texto do registro, sem marcação, para pedir um mapa novo. */
        brief: string
        /** O mapa que a entrada do diário já cita, quando o lugar ainda não tem imagem. */
        suggestedMap: { id: string; versionId: string; name: string } | null
    }
}

export interface AtlasSuggestionDto {
    key: string
    source: "entry" | "play" | "plan"
    entryId: string
    title: string
    /** De onde veio: o título do acontecimento ou da cena jogada. */
    reason: string
    /** Quando foi jogado, ou o rótulo da cronologia. */
    when: string
}

export interface AtlasSavedDto {
    id: string
    revision: number
}

/** Montagem do atlas pela IA (DND-155), só do mestre. */
export type AssemblyReviewDto = { /** Identifica a dúvida nas decisões do mestre. */ id: string; title: string } & (
    | { kind: "parent"; entryId: string; reason: "ambiguous" | "uncertain" | "cycle" | "unplaced" | "manual" | "released"; options: { entryId: string; title: string }[] }
    | { kind: "hidden"; entryId: string } | { kind: "new"; entryId: string }
    | { kind: "point"; entryId: string; /** O mapa em que o ponto falta. */ placeId: string; placeTitle: string; /** O que está escrito no mapa. */ read: string; point: AtlasPoint | null }
    | { kind: "map"; source: { materialId: string; version: number; page: number }; options: { entryId: string; title: string }[]; /** Nome que o mapa parece ter, fora do diário. */ name: string; failure: string | null; /** Ler de novo pode ser cobrado outra vez. */ charged: boolean }
)

export interface AssemblyDto {
    canEdit: boolean
    /** `null`: nunca foi montado. */
    state: "running" | "ready" | "failed" | "canceled" | null
    revision: number
    progress: { stage: AssemblyStage; done: number; total: number }
    failure: string | null
    ai: { text: boolean; vision: boolean }
    /** O que ficou de fora: lugares além do limite do atlas, mapas ainda não lidos e textos novos fora do custo confirmado. */
    left: { places: number; maps: number; texts: number }
    review: AssemblyReviewDto[]
    cost: { usd: number | null; calls: number }
    finishedAt: string | null
}

export interface AssemblyEstimateDto {
    places: number
    scenes: number
    /** Páginas com mapa que ainda não foram ligadas a um lugar. */
    pages: number
    /** Quantos mapas esta montagem lê, no máximo. */
    maps: number
    calls: number
    usd: number | null
    /** Identifica este trabalho: volta no pedido, e o custo confirmado é o deste. */
    reference: string
}
