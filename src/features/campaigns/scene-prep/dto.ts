import type { Dimensions, Grid } from "../maps/schema"
import type { View } from "../tokens/schema"
import type { Vision } from "../vision/schema"
import type { Candidate } from "./candidates"
import type { Exposure, PlaceKind, PlaceState } from "./constants"
import type { Finding, ImageEdit, PlaceSource, Rect } from "./schema"

/** O que a tela do mestre recebe da preparação de um lugar (DND-136). Nada disto vai para um jogador. */

type StepDto = { state: PlaceState; failure: string | null }

export interface PlaceMapDto extends Dimensions {
    id: string
    name: string
    /** A última versão com a imagem que este lugar preparou: a calibração feita depois já conta. */
    versionId: string
    /** Versão atual do mapa, quando ele ganhou outra imagem fora daqui. Ela ainda não foi conferida neste lugar. */
    replacedBy: string | null
    version: number
    revision: number
    image: string
    thumbnail: string
    calibrated: boolean
    exposure: Exposure | null
    archived: boolean
}
export interface PlaceImageDto {
    id: string
    name: string
    image: string
    exposure: Exposure | null
}
export interface PlaceInspectionDto extends StepDto {
    /** Imagem conferida. */
    key: string
    area: Rect | null
    findings: Finding[]
    grid: boolean
    limitUsd: number
}
export interface PlaceRunDto {
    revision: number
    /** Há algo na fila ou em andamento. */
    running: boolean
    kind: PlaceKind | null
    name: string
    source: PlaceSource | null
    edit: ImageEdit | null
    origin: StepDto & { candidates: Candidate[] }
    image: StepDto & { map: PlaceMapDto | null; asset: PlaceImageDto | null }
    review: StepDto & { findings: Finding[]; confirmedAt: string | null }
    inspection: PlaceInspectionDto | null
    scene: StepDto
}
/** Cena da mesa ligada à cena do roteiro. */
export interface LinkedSceneDto extends Dimensions {
    id: string
    name: string
    revision: number
    mapId: string
    mapVersionId: string
    live: boolean
    walls: number
    doors: number
}
export interface PlaceDto {
    id: string
    sessionId: string
    title: string
    summary: string
    /** A cena já aconteceu: a preparação dela só pode ser lida. */
    played: boolean
    /** O que o roteiro liga agora, mesmo que a cena da mesa já não exista. */
    sceneId: string | null
    imageId: string | null
    linked: LinkedSceneDto | null
    run: PlaceRunDto | null
}
export interface PlacesDto {
    campaignId: string
    /** Revisão do roteiro que esta leitura mostra: ligar a leva de volta. */
    planRevision: number
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    places: PlaceDto[]
}
export interface PlaceEstimateDto {
    scenes: number
    /** Preço de uma imagem e do lote inteiro. Nulo: o provedor não informa o preço. */
    eachUsd: number | null
    totalUsd: number | null
    model: string | null
}
export interface ExposureDto {
    exposure: Exposure | null
    /** Os jogadores já veem esta imagem agora. */
    shown: boolean
}
export interface CorrectionDto {
    mapId: string
    versionId: string
    calibrated: boolean
    /** Cenas privadas que passaram a usar a imagem nova. */
    scenes: number
}
/** A cena como um jogador a veria, com o que ainda está em preparação. */
export interface ScenePreviewDto {
    sceneId: string
    revision: number
    name: string
    map: Dimensions & { image: string; thumbnail?: string; grid: Grid }
    /** Personagens que podem servir de ponto de vista. */
    members: { id: string; name: string }[]
    items: View[]
    vision: Vision
    doors: { a: { x: number; y: number }; b: { x: number; y: number }; open: boolean }[]
    exposure: Exposure | null
}
