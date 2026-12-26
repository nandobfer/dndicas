import mongoose from "mongoose"
import type { ChapterPartKind, ChapterStage } from "../chapters/constants"
import type { ChapterPacing, ChapterPart, SessionOption } from "../chapters/types"
import type { PlanSection } from "../plan/constants"
import type { Source } from "../server/structure/blocks"
import type { Budget } from "../server/structure/capacity"
import type { Fact, Reading } from "../server/structure/reading"
import type { StructureFailure, StructureFreedom, StructureState } from "../structure/constants"
import type { Metered } from "../preparation-telemetry-catalog"

/**
 * Preparação de capítulos (DND-129), só do mestre: uma por capítulo, com andamento, gasto e erro próprios. Nada daqui entra no plano
 * nem no diário antes de o mestre aplicar.
 */

/** Páginas de um material que o capítulo usa. */
export type ChapterScope = { materialId: string; versionId: string; version: number; from: number; to: number }
/** `oneShot`: fixado no início (DND-169): continuar repete os mesmos pedidos, e o que já foi pago serve de novo. */
export type ChapterConfig = ChapterPacing & { freedom: StructureFreedom; scopes: ChapterScope[]; guidance: string }

/** O que a campanha era quando a rodada começou: a retomada repete os mesmos pedidos, e o que já foi pago é reaproveitado. */
export type ChapterContext = {
    chapter: { title: string; summary: string; levels: string }
    /** Publicado no diário. */
    happened: string
    /** Situação publicada e, à parte, o que o mestre ainda não publicou. */
    now: string
    draft: string
    /** O que o mestre escreveu, bloqueou ou criou à mão neste capítulo. */
    master: string
    story: string
    /** Data da história, arcos abertos e relógios (DND-141): intenção secreta, não fato. */
    arcs?: string
    /** Capítulos anteriores, com o que já foi aprofundado, e só o resumo dos seguintes. */
    before: string
    after: string
    party: string
    /** O texto inteiro das fichas de `records` que não cabem numa frase. */
    sheets?: string
    /** Quem e o que já existe na campanha. */
    records: { id: string; kind: string; title: string; role: string; entryId: string | null }[]
    /** Os outros capítulos, para conexões e impactos. */
    chapters: { id: string; title: string }[]
    /** Marcos deste capítulo e dos anteriores, na ordem. `own`: deste capítulo e ainda por acontecer. */
    milestones: { id: string; title: string; own: boolean }[]
    /**
     * As fontes como estavam: nome, categoria e ordem de cada material, as páginas já lidas do trecho, e o que a estruturação e as
     * divergências decididas dizem do resto. Tudo isto entra no texto dos pedidos.
     */
    sources: { materials: (Source & { parts: number[] })[]; gaps: { materialId: string; parts: number }[]; facts: Fact[]; rules: string; decisions: Reading["context"]["decisions"] }
}

export type ChapterPrepDoc = {
    /** O próprio capítulo. */
    _id: string
    campaignId: string
    instance: string
    ownerId: string
    config: ChapterConfig
    state: StructureState
    failure?: StructureFailure
    /** Toda decisão do mestre e toda rodada concluída avançam a revisão; o andamento do worker, não. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    /** Tamanho dos pedidos: a retomada divide do mesmo jeito. */
    budget?: Budget
    redo?: { part: string; guidance: string }
    /** Capítulos preparados juntos. */
    batch: string
    /** Capítulos do mesmo lote que este usa: espera por eles, mas não para se falharem. */
    waits: string[]
    /** Algum deles falhou ou foi parado: este seguiu só com a estrutura. */
    alone: string[]
    /** Nulo também quando ele é grande demais para ficar aqui (`frozen.ts`). */
    context: ChapterContext | null
    /** A proposta no início da rodada. `out`: recusado, tirado do plano ou já jogado; só serve para não voltar. */
    known: { id: string; kind: ChapterPartKind; section: PlanSection | null; title: string; target: string | null; /** Ficha aplicada. */ entryId: string | null; out: boolean }[]
    progress: { stage: ChapterStage; done: number; total: number }
    gaps: { materialId: string; parts: number }[]
    /** Informações que não couberam nas rodadas anteriores à DND-161. */
    trimmed: number
    options: SessionOption[]
    chosen: string | null
    /** Motivos que a IA deu para outros capítulos mudarem. */
    told: { chapterId: string; reason: string }[]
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
    appliedAt?: number
}

export type ChapterPartDoc = Omit<ChapterPart, "id"> & {
    _id: string
    campaignId: string
    chapterId: string
    at: number
    /** Ficha aplicada: a entrada do diário. */
    applied?: { entryId: string }
    updatedAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const chapterPreps = () => collection<ChapterPrepDoc>("campaign_chapter_preps"),
    chapterParts = () => collection<ChapterPartDoc>("campaign_chapter_parts")

export async function chapterIndexes() {
    await Promise.all([
        chapterPreps().createIndex({ instance: 1, state: 1, next: 1 }),
        chapterPreps().createIndex({ campaignId: 1, updatedAt: -1 }),
        chapterParts().createIndex({ campaignId: 1, chapterId: 1, at: 1 }),
    ])
}
