import type { JournalEntryKind } from "../journal/constants"
import type { PlanLevels } from "../plan/schema"
import type { SheetKind, StructureFreedom, StructureStage, StructureState } from "./constants"
import type { Place } from "./identify"
import type { Segment, StructureContent, StructureItem } from "./types"

/** O que a tela recebe da estruturação (DND-128). Só o mestre lê. */

export type StructureItemDto = Omit<StructureItem, "machine" | "edit"> & {
    /** O que vale agora. */
    content: StructureContent
    /** Texto da IA, quando o mestre mudou algo. */
    original: StructureContent | null
    /** Ficha aprovada: a entrada do diário. */
    entryId: string | null
}

export interface StructureRecordDto {
    /** `entry:<id>`, `npc:<id>` ou `character:<id>`. */
    id: string
    entryId: string | null
    kind: JournalEntryKind
    title: string
    /** Começo do texto, para distinguir registros de mesmo nome. */
    excerpt: string
}

export interface ContradictionDto {
    id: string
    topic: string
    reason: string
    kept: Segment
    dropped: Segment
    swapped: boolean
}

/** Alguém que os materiais citam e a proposta não usou, com o que foi lido. */
export interface MissingDto {
    id: string
    kind: SheetKind
    name: string
    segments: Segment[]
    /** No modo Fiel, o que a conferência com a fonte não confirmou: não entra na ficha. */
    unchecked: Segment[]
}
/** Duas fichas que podem ser a mesma coisa. */
export interface DoubtDto {
    id: string
    a: string
    b: string
    reason: string
}

/** `usd` nulo: alguma chamada não teve o preço informado. */
export interface CostDto {
    usd: number | null
    calls: number
}

export interface StructureRunDto {
    revision: number
    state: StructureState
    failure: string | null
    config: { materials: string[]; idea: string; houseRules: string; freedom: StructureFreedom; levels: PlanLevels | null; chapters: number | null }
    progress: { stage: StructureStage; done: number; total: number }
    /** Item sendo refeito sozinho. */
    redoing: string | null
    gaps: { materialId: string; title: string; parts: number }[]
    /** Informações que não couberam. Só em propostas anteriores à DND-161: hoje nada é cortado. */
    trimmed: number
    missing: MissingDto[]
    doubts: DoubtDto[]
    contradictions: ContradictionDto[]
    /** Materiais com versão mais nova do que a usada. */
    outdated: number
    /** Pago nesta campanha inteira, somando todas as rodadas. */
    cost: CostDto
    /** Só a rodada atual ou a última, e quanto custou cada etapa dela. */
    round: CostDto & { stages: Partial<Record<StructureStage, CostDto>> }
    finishedAt: string | null
    reviewedAt: string | null
}

export interface StructureDto {
    campaignId: string
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    run: StructureRunDto | null
    items: StructureItemDto[]
    /** Registros citados pela proposta ou oferecidos como destino. */
    records: StructureRecordDto[]
    /** Título de cada material citado e nome da parte, por `material:versão:parte`. */
    sources: { titles: Record<string, string>; labels: Record<string, string> }
}

/** `usd` nulo: não há base para estimar, e a tela diz isso. */
export interface StructureEstimateDto {
    calls: number
    usd: number | null
}

export interface IdentifyOptionDto {
    href: string
    title: string
    kind: JournalEntryKind | "catalog"
    /** Só dos registros da campanha. */
    excerpt?: string
}
export interface IdentifiedDto {
    /** Como está escrito no texto. */
    text: string
    kind: JournalEntryKind | "catalog"
    name: string
    count: number
    /** Mais de um registro possível: cada citação é decidida sozinha, porque pode ser outra pessoa. */
    places?: Place[]
    chosen: IdentifyOptionDto | null
    options: IdentifyOptionDto[]
}
export interface IdentificationDto {
    id: string
    state: "running" | "done" | "failed"
    failure: string | null
    mentions: IdentifiedDto[]
    relations: { entryId: string; kind: JournalEntryKind; title: string; label: string }[]
}
