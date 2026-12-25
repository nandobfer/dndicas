import mongoose from "mongoose"
import type { Grid } from "../maps/schema"
import type { Metered } from "../preparation-telemetry-catalog"
import type { Candidate } from "../scene-prep/candidates"
import type { PlaceFailure, PlaceKind, PlaceState } from "../scene-prep/constants"
import type { Finding, ImageEdit, PlaceSource, Rect } from "../scene-prep/schema"

/**
 * Preparação do lugar de uma cena do roteiro (DND-136). O `_id` é o da cena no plano: uma preparação por cena. Cada parte guarda o
 * próprio estado e a própria falha. Só o mestre lê.
 */
export const PLACE_TASKS = ["origin", "image", "inspect"] as const
export type PlaceTask = (typeof PLACE_TASKS)[number]
type Step = { state: PlaceState; failure?: PlaceFailure }

export type PlaceInspection = Step & {
    /** Origem conferida: outra imagem pede outra conferência. */
    key: string
    source: PlaceSource | null
    /** O mestre pediu outra vez a mesma imagem: a resposta guardada não serve. */
    force?: boolean
    /** Identidade da chamada paga. */
    operation: string
    /** Marcado antes de enviar: sem resposta depois disso, a chamada nunca é repetida sozinha. */
    dispatched?: boolean
    /** Teto autorizado, para este lote inteiro. */
    limitUsd: number
    batch: string
    /** O pedido trouxe várias cenas. Só para a coleta (DND-147). */
    several?: boolean
    /** Modelo que o mestre viu ao autorizar. */
    model: string
    area?: Rect | null
    findings?: Finding[]
    grid?: GridGuess | null
}
/** Grade vista na imagem original, em frações da largura dela. É só um ponto de partida: nunca conta como calibrada. */
export type GridGuess = Pick<Grid, "size" | "x" | "y">

/** Marca do texto da cena para o qual a imagem foi escolhida, e quando. */
export type PlaceGround = { stamp: string; at: number }

/** Mapa, ambientação ou os dois, já prontos, com a conferência do mestre. */
export type PlaceAccepted = {
    kind: PlaceKind
    source: PlaceSource
    edit: ImageEdit
    name: string
    mapId: string | null
    versionId: string | null
    assetId: string | null
    review: ScenePrepDoc["review"]
    scene: PlaceState
    ground?: PlaceGround | null
}

export type ScenePrepDoc = {
    _id: string
    instance: string
    campaignId: string
    sessionId: string
    createdBy: string
    revision: number
    kind: PlaceKind | null
    origin: Step & { candidates: Candidate[] }
    source: PlaceSource | null
    edit: ImageEdit | null
    name: string
    /** Ausente nas escolhas de antes da DND-138. */
    ground?: PlaceGround | null
    /** `turn` conta os pedidos: a operação de cada recurso é `place:<cena>:<turn>:…`, e a retomada a repete. */
    image: Step & {
        turn: number
        /** O que estava pronto antes deste pedido: a versão nova continua no mesmo mapa, e parar devolve tudo como estava. */
        before?: PlaceAccepted | null
        mapId?: string | null
        versionId?: string | null
        assetId?: string | null
    }
    review: Step & { findings: Finding[]; confirmedAt?: number }
    inspection: PlaceInspection | null
    scene: Step & { turn: number; sceneId: string | null }
    /** O que a fila tem a fazer, na ordem. Vazia: parada. */
    tasks: PlaceTask[]
    attempts: number
    next: number
    claim?: string
    until?: number
    /** Da primeira tarefa da fila. Sai com ela: a seguinte, ou a mesma pedida de novo, é outra medição. */
    metered?: Metered
    createdAt: number
    updatedAt: number
}

/** Resposta já paga de uma imagem, para o mesmo modelo: outra cena com a mesma página a reaproveita. */
export type PlaceAnswerDoc = { _id: string; campaignId: string; area: Rect | null; findings: Finding[]; grid: GridGuess | null; createdAt: number }
export const placeAnswers = () => mongoose.connection.collection<PlaceAnswerDoc>("campaign_scene_inspections")

export const scenePreps = () => mongoose.connection.collection<ScenePrepDoc>("campaign_scene_preps")

export async function scenePrepIndexes() {
    await Promise.all([scenePreps().createIndex({ campaignId: 1, sessionId: 1 }), scenePreps().createIndex({ instance: 1, "tasks.0": 1, next: 1 })])
}
