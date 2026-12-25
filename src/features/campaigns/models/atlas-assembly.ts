import mongoose from "mongoose"
import type { Claim, MapLabel, ParentReason } from "../atlas/assembly"
import type { AssemblyStage, AssemblyTrigger } from "../atlas/assembly-schema"
import type { AtlasLevel } from "../atlas/constants"
import type { AtlasPoint } from "../atlas/schema"
import type { Metered } from "../preparation-telemetry-catalog"
import type { PlaceFailure } from "../scene-prep/constants"
import type { Rect } from "../scene-prep/schema"
import type { StructureFailure, StructureState } from "../structure/constants"

/** Montagem do atlas pela IA (DND-155), só do mestre. O que ela criou está nas coleções do atlas; aqui ficam a fila, o que foi lido e o que o mestre decidiu. */

export type AssemblyDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    state: StructureState
    failure?: StructureFailure
    /** Todo início, fim e parada avançam a revisão; o andamento, não. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    trigger: AssemblyTrigger
    /** Última aprovação que pediu a montagem. */
    requestedAt: number
    /** Algo foi aprovado durante a montagem: ao terminar, ela confere de novo. */
    again?: boolean
    /** Lugares, cenas e páginas enviados e ainda sem resposta gravada: podem ter sido cobrados em qualquer lote, e só o mestre os manda de novo. */
    asked?: string[]
    /** O que o mestre confirmou pagar (`textKey` e `mapKey`). Ausente: uma aprovação pediu a montagem, e ela lê tudo o que é novo. */
    approved?: string[]
    /** Quantos mapas esta montagem ainda pode ler. */
    budget: number
    progress: { stage: AssemblyStage; done: number; total: number }
    /** O que ficou de fora: por limite ou, em `texts`, por não estar no custo que o mestre confirmou. */
    left: { places: number; maps: number; texts: number }
    /** Onde a IA acha que a cena se passa, quando ela não cita um lugar. */
    scenes: { id: string; digest: string; entryId: string | null }[]
    /** O itinerário que a IA criou e a revisão que ela deixou: outra revisão é uma edição do mestre. */
    journey?: { id: string; revision: number }
    totals: { runs: number; failures: number; ms: number }
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    finishedAt?: number
    /** Só para a coleta (DND-147). */
    metered?: Metered
}

export type PlacementDoubt =
    | { key: string; kind: "parent"; reason: ParentReason | "manual" | "released"; options: string[] }
    | { key: string; kind: "hidden" | "new" }
    | { key: string; kind: "point"; nodeId: string; name: string; point: AtlasPoint | null }

export type PlacementField = "parent" | "level" | "map"
/** O que a IA leu de um local do diário e o que o mestre já decidiu sobre ele. */
export type PlacementDoc = {
    /** `<campanha>:<entrada>`. */
    _id: string
    campaignId: string
    entryId: string
    /** Texto que a IA leu: igual, não é pago de novo. */
    digest: string
    claims: Claim[]
    level: AtlasLevel | null
    number: string
    /** Trecho que mostra que ele é o nível mais alto; vazio se o texto não diz. */
    top: string
    /** A IA o pôs no atlas. */
    placed?: boolean
    /** O mestre o tirou: nunca volta sozinho. */
    removed?: boolean
    /** Decidido pelo mestre: a IA não muda mais. */
    by: Partial<Record<PlacementField, boolean>>
    /** Mapas de que o mestre apagou o ponto. */
    unmarked: string[]
    doubts: PlacementDoubt[]
    dismissed: string[]
    /** O que o mestre mudou no que a IA fez, para medir o acerto. */
    corrected: string[]
    updatedAt: number
}

/** `sent`: enviada e sem resposta, pode ter sido cobrada; `doubt`: espera o mestre dizer de que lugar é. */
export const PAGE_STATES = ["queued", "sent", "read", "done", "doubt", "none", "failed", "dismissed"] as const
export type PageState = (typeof PAGE_STATES)[number]
/** Uma página de material com mapa. A leitura é da página, e serve para sempre. */
export type AtlasPageDoc = {
    /** `<campanha>:<material>:<versão>:<página>`. */
    _id: string
    campaignId: string
    materialId: string
    version: number
    page: number
    title: string
    label: string
    state: PageState
    failure?: PlaceFailure
    entryId: string | null
    options: string[]
    /** Lugar que o mapa mostra e que ainda não está no diário. */
    name: string
    level: AtlasLevel | null
    /** Os locais que a IA tinha para escolher quando a classificou: com outros, uma página sem lugar é vista de novo. */
    book?: string
    /** Passada que a enviou: só ela grava a resposta. */
    claim?: string
    /** O mestre disse de que lugar é o mapa: vale mesmo num lugar já liberado, até ele mudar a imagem do lugar à mão. */
    confirmed?: boolean
    reading?: { area: Rect | null; labels: MapLabel[] }
    map?: { mapId: string; versionId: string }
    attempts: number
    updatedAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const assemblies = () => collection<AssemblyDoc>("campaign_atlas_assemblies"),
    placements = () => collection<PlacementDoc>("campaign_atlas_placements"),
    atlasPages = () => collection<AtlasPageDoc>("campaign_atlas_pages")

/** Registro de um local que a IA ainda não leu. */
export const blankPlacement = (campaignId: string, entryId: string): PlacementDoc => ({ _id: placementId(campaignId, entryId), campaignId, entryId, digest: "", claims: [], level: null, number: "", top: "", by: {}, unmarked: [], doubts: [], dismissed: [], corrected: [], updatedAt: Date.now() })
export const placementId = (campaignId: string, entryId: string) => `${campaignId}:${entryId}`
export const pageId = (campaignId: string, page: { materialId: string; version: number; page: number }) => `${campaignId}:${page.materialId}:${page.version}:${page.page}`

export const assemblyIndexes = () =>
    Promise.all([assemblies().createIndex({ instance: 1, state: 1, next: 1 }), placements().createIndex({ campaignId: 1 }), atlasPages().createIndex({ campaignId: 1, state: 1 })])
