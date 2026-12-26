import mongoose from "mongoose"
import type { PlanPacing } from "../chapters/types"
import type { PrepStage, PrepVersionKind, SceneType } from "../session-prep/constants"
import type { RewriteInput } from "../session-prep/schema"
import type { SessionPlace } from "../session-prep/timing"
import type { PrepBlock } from "../session-prep/types"
import type { StructureFailure, StructureFreedom, StructureState } from "../structure/constants"
import type { Budget } from "../server/structure/capacity"
import type { ChapterContext, ChapterScope } from "./chapters"
import type { Metered } from "../preparation-telemetry-catalog"
import type { Route } from "../session-routes/types"

/**
 * Preparação de sessões (DND-130), só do mestre: uma por sessão do plano, com andamento, gasto e erro próprios. As cenas são itens
 * do plano da campanha; aqui fica o que está escrito nelas.
 */

/** `manual`: o mestre escreveu sem passar pela janela de preparar, então os trechos ainda não foram escolhidos. */
export type PrepConfig = PlanPacing & { freedom: StructureFreedom; scopes: ChapterScope[]; guidance: string; manual?: boolean }

/** O que a campanha era quando a rodada começou. A retomada repete os mesmos pedidos, e o que já foi pago é reaproveitado. */
export type PrepContext = Pick<ChapterContext, "now" | "draft" | "story" | "arcs" | "party" | "sheets" | "records" | "sources"> & {
    session: { title: string; summary: string; chapter: string; chapterSummary: string; levels: string }
    /** Situações, descobertas e marcos que esta sessão prevê, com código próprio. */
    /** Minutos, no ritmo do grupo, e prioridade: só na one-shot, como o mestre os deixou no capítulo (DND-169). */
    covers: { id: string; label: string; title: string; text: string; minutes?: number | null; required?: boolean }[]
    /** O resto do capítulo, que é só plano. */
    chapterBrief: string
    /** Publicado para o grupo todo: o único que a recapitulação lê. */
    told: string
    /** Publicado só para o mestre ou para alguns jogadores. */
    secret: string
    /** O que o mestre escreveu ou travou no roteiro. */
    master: string
    /** Sessões anteriores e seguintes: planos. */
    before: string
    after: string
    houseRules: string
    /** Só na one-shot (DND-169). */
    place?: SessionPlace
    characters: { id: string; name: string; text: string; seen: number; low: boolean }[]
    /** Cenas que a sessão já tem, na ordem. */
    scenes: { id: string; title: string; summary: string; /** Criada ou mudada pelo mestre: a IA não a tira. */ mine: boolean; pace: { type: SceneType; required: boolean; minutes: number | null } | null }[]
    /** Blocos de agora, para a IA dizer o que atualiza. `out`: o mestre tirou. */
    blocks: { id: string; sceneId: string | null; kind: PrepBlock["content"]["kind"]; title: string; out: boolean }[]
}

export type SessionPrepDoc = {
    /** A própria sessão do plano. */
    _id: string
    campaignId: string
    instance: string
    ownerId: string
    config: PrepConfig
    state: StructureState
    failure?: StructureFailure
    /** Todo início, fim e parada avançam a revisão; o andamento do worker e a edição de um bloco, não. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    /** Tamanho dos pedidos: a retomada divide do mesmo jeito. */
    budget?: Budget
    rewrite?: RewriteInput
    batch: string
    /** Sessões do mesmo lote que vêm antes: espera por elas, mas não para se falharem. */
    waits: string[]
    alone: string[]
    /** Nulo também quando ele é grande demais para ficar aqui (`frozen.ts`). */
    context: PrepContext | null
    /** Nome e resumo de cada cena como a IA os escreveu: a que está diferente no plano foi mudada pelo mestre. */
    wrote: { id: string; title: string; summary: string }[]
    progress: { stage: PrepStage; done: number; total: number }
    gaps: { materialId: string; parts: number }[]
    /** Informações que não couberam nas rodadas anteriores à DND-161. */
    trimmed: number
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    finishedAt?: number
    /** Rodada de "Preparar one-shot" que pediu esta execução (DND-174). Nulo: foi o mestre. */
    by?: string | null
    /** Só para a coleta (DND-147). */
    metered?: Metered
    /** Última mudança do mestre e a última versão guardada, para a cópia depois de um tempo parado. */
    editedAt?: number
    savedAt?: number
    /** Só para disputar com quem muda um trecho (`holdDestinations`): ninguém o lê. */
    heldAt?: number
    lastVersion: number
}

export type SessionBlockDoc = Omit<PrepBlock, "id"> & { _id: string; campaignId: string; updatedAt: number }

/** Uma cópia do roteiro, com as cenas como estavam. */
export type SessionVersionDoc = {
    _id: string
    campaignId: string
    sessionId: string
    version: number
    kind: PrepVersionKind
    name: string
    /** `sceneId` e `imageId`: a cena da mesa e a imagem ligadas. As cópias mais antigas não os têm. */
    scenes: { id: string; title: string; summary: string; involved: string[]; sceneId?: string | null; imageId?: string | null }[]
    blocks: PrepBlock[]
    /** Só nas de uma partida: o caminho em que ela começou (DND-175). Ausente: o roteiro como ele é. */
    route?: Route
    createdAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const sessionPreps = () => collection<SessionPrepDoc>("campaign_session_preps"),
    sessionBlocks = () => collection<SessionBlockDoc>("campaign_session_blocks"),
    sessionVersions = () => collection<SessionVersionDoc>("campaign_session_versions")

export async function sessionPrepIndexes() {
    await Promise.all([
        sessionPreps().createIndex({ instance: 1, state: 1, next: 1 }),
        sessionPreps().createIndex({ campaignId: 1, updatedAt: -1 }),
        sessionBlocks().createIndex({ campaignId: 1, sessionId: 1, order: 1 }),
        sessionBlocks().createIndex({ campaignId: 1, sceneId: 1, order: 1 }),
        sessionVersions().createIndex({ campaignId: 1, sessionId: 1, version: -1 }, { unique: true }),
    ])
}
