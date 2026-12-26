import mongoose from "mongoose"
import type { CampaignDefaults } from "../format/schema"
import type { PlayTime } from "../format/budget"
import type { CutKind, SheetKind, StorySection, StructureFailure, StructureFreedom, StructureKind, StructureStage, StructureState } from "../structure/constants"
import type { Budget } from "../server/structure/capacity"
import type { Segment, StructureItem } from "../structure/types"
import type { PlanLevels } from "../plan/schema"
import type { Metered } from "../preparation-telemetry-catalog"

/**
 * Estruturação da campanha (DND-128), só do mestre. Uma por campanha: refazer atualiza a mesma proposta. Nada daqui entra no
 * plano nem no mundo antes da aprovação.
 */
export type StructureConfig = {
    /** Versão de cada material usada nesta rodada: a origem dos trechos aponta para ela. */
    materials: { materialId: string; versionId: string; version: number }[]
    idea: string
    houseRules: string
    freedom: StructureFreedom
    levels: PlanLevels | null
    chapters: number | null
    /** O previsto da one-shot no início da rodada (DND-169): continuar ou refazer usa o mesmo tempo, e o que já foi pago serve de novo. */
    oneShot?: CampaignDefaults
}

/** O que a fonte tem e a one-shot condensou ou reservou. `segments`: o que foi lido, com a origem. */
export type Cut = { id: string; kind: CutKind; title: string; reason: string; minutes: number | null; segments: Segment[] }

/** Contradição entre fontes ou com o que o mestre escreveu: os dois lados, e qual está valendo. */
export type Contradiction = { id: string; topic: string; reason: string; kept: Segment; dropped: Segment }

/** `segments`: os fatos lidos, com a origem de cada um. `unchecked`: no modo Fiel, os que a conferência com a fonte não confirmou; nunca viram ficha. */
export type MissingEntity = { id: string; kind: SheetKind; name: string; aliases: string[]; segments: Segment[]; unchecked?: Segment[] }
export type Doubt = { id: string; a: string; b: string; reason: string }
/** Cada lado é `<tipo>:<nome normalizado>`. */
export type Identity = { a: string; b: string; same: boolean }

export type StructureDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    config: StructureConfig
    state: StructureState
    failure?: StructureFailure
    /** Toda decisão do mestre e toda rodada concluída avançam a revisão; o andamento do worker, não. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    /** Conta os inícios, as atualizações e os pedidos de refazer; continuar de onde parou é a mesma rodada. Separa o gasto de cada uma. */
    round?: number
    /** Refazer só um item, com a orientação do mestre. */
    redo?: { item: string; guidance: string }
    /** Proposta no início da rodada: o que o mestre mexe durante ela não muda os pedidos já pagos. */
    known: { id: string; kind: StructureKind; section: StorySection | null; title: string; target: string | null; aliases?: string[]; /** Decidido, bloqueado ou editado: fica na proposta de qualquer jeito. */ kept?: true; /** Ficha que o mestre incluiu a partir dos fatos lidos. */ included?: true }[]
    /** Tamanho dos pedidos desta rodada: a retomada divide do mesmo jeito. */
    budget?: Budget
    progress: { stage: StructureStage; done: number; total: number }
    /** Páginas dos materiais que não estavam lidas. `trimmed`: fatos que não couberam nas rodadas anteriores à DND-161. */
    gaps: { materialId: string; parts: number }[]
    trimmed: number
    contradictions: Contradiction[]
    /** Contradições em que o mestre escolheu o outro lado. */
    swapped: string[]
    /** Nomes lidos que a proposta não usou, com o que as fontes dizem deles. */
    missing?: MissingEntity[]
    /** Nomes que o mestre dispensou (`missing[].id`): não voltam. */
    dismissed?: string[]
    /** Pares de fichas que podem ser a mesma coisa. */
    doubts?: Doubt[]
    /** O que não entrou inteiro na one-shot. */
    cuts?: Cut[]
    /** O tempo de jogo com que o mestre recalculou a proposta, sem refazê-la. Sem ele, vale o do início da rodada. */
    time?: PlayTime
    /** O que o mestre já respondeu sobre pares de nomes. */
    identities?: Identity[]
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
    /** O mestre concluiu a revisão. */
    reviewedAt?: number
    /** Última aprovação concluída: a montagem do atlas (DND-155) parte dela. */
    approvedAt?: number
}

/** Resposta aproveitável de uma etapa. O id vem do conteúdo pedido: pedido igual nunca é pago duas vezes. */
export type StageDoc = {
    /** `<campanha>:<hash do pedido>`. */
    _id: string
    campaignId: string
    /** Etapa da estruturação (DND-128) ou da preparação de um capítulo (DND-129). */
    stage: string
    output: unknown
    /** O pedido inteiro não coube na resposta ou no tempo: a retomada já o faz dividido. `slow`: vezes em que passou do tempo. */
    refused?: true
    slow?: number
    /** Pedidos de rodadas que já contam com esta resposta (`StageJob.round`): continuam com ela se as instruções do agente mudarem. */
    rounds?: string[]
    updatedAt: number
}

export type ItemDoc = Omit<StructureItem, "id"> & {
    _id: string
    campaignId: string
    /** Posição na lista da proposta. */
    at: number
    /**
     * Ficha aprovada: a entrada, a revisão que a aprovação deixou e se os links e relações já entraram. `relink`: já estava completa e
     * só espera um link opcional para quem foi aprovado depois.
     */
    applied?: { entryId: string; revision: number; linked: boolean; relink?: true }
    updatedAt: number
}

/** Texto do diário em que o mestre pediu para achar quem é citado. Some sozinho depois de um dia. */
export type IdentifyDoc = {
    _id: string
    instance: string
    campaignId: string
    ownerId: string
    /** Entrada do texto, para não sugerir ela mesma. */
    entryId: string | null
    text: string
    state: "running" | "done" | "failed"
    failure?: StructureFailure
    output?: unknown
    attempts: number
    next: number
    claim?: string
    until?: number
    createdAt: Date
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const structures = () => collection<StructureDoc>("campaign_structures"),
    structureStages = () => collection<StageDoc>("campaign_structure_stages"),
    structureItems = () => collection<ItemDoc>("campaign_structure_items"),
    identifications = () => collection<IdentifyDoc>("campaign_identifications")

export async function structureIndexes() {
    await Promise.all([
        structures().createIndex({ instance: 1, state: 1, next: 1 }),
        structureStages().createIndex({ campaignId: 1, updatedAt: -1 }),
        structureStages().createIndex({ rounds: 1 }, { sparse: true }),
        structureItems().createIndex({ campaignId: 1, at: 1 }),
        identifications().createIndex({ instance: 1, state: 1, next: 1 }),
        identifications().createIndex({ createdAt: 1 }, { expireAfterSeconds: 86400 }),
    ])
}
