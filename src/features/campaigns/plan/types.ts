import type { JournalEntryKind } from "../journal/constants"
import type { JournalMentionDto } from "../journal/types"
import type { PlanKind, PlanVersionKind } from "./constants"
import type { PlanArc, PlanChanges, PlanPath, PlanStory } from "./schema"

export interface PlanNode extends Required<PlanChanges> {
    /** Permanente: sobrevive a mover, renomear, restaurar e às próximas etapas da preparação. */
    id: string
    kind: PlanKind
    parentId: string | null
    /** Posição entre os irmãos, sem buracos. */
    order: number
}

export interface PlanContent {
    nodes: PlanNode[]
    paths: PlanPath[]
    arcs: PlanArc[]
    currentNodeId: string | null
    /** Do que a campanha trata; nulo até o mestre escrever ou aprovar (DND-128). */
    story: PlanStory | null
}

/** Como o plano pode estar gravado: sem os campos que vieram depois (DND-128 e DND-129). */
type Later = "levels" | "brief" | "session"
export type StoredPlanContent = Omit<PlanContent, "nodes" | "story"> & { nodes: (Omit<PlanNode, Later> & Partial<Pick<PlanNode, Later>>)[]; story?: PlanStory | null }

export type PlanIssueKind = "impossible" | "late" | "exclusive"
export interface PlanIssue {
    nodeId: string
    kind: PlanIssueKind
    text: string
}

/** Fato confirmado: entrada do diário que o mestre marcou como acontecida, com o texto que os jogadores leem. */
export interface PlanFactDto {
    entryId: string
    kind: JournalEntryKind
    title: string
    excerpt: string
    /** Rótulo de data da cronologia: só texto. */
    label: string
    /** Entradas citadas, para o filtro por entidade. */
    refs: string[]
    /** Só o mestre sabe: não entra em nada que se leia ao grupo. */
    masterOnly: boolean
}

export interface CampaignPlanDto extends PlanContent {
    campaignId: string
    revision: number
    canEdit: boolean
    /** Número da versão imutável do plano original; nulo até ser definido. */
    originalVersion: number | null
    /** O que aconteceu, na ordem da história: a da cronologia do diário e, sem ela, a da criação da entrada. */
    facts: PlanFactDto[]
    /** Entradas, cenas e imagens citadas no plano. O que foi excluído não vem. */
    entries: JournalMentionDto[]
    scenes: { id: string; name: string; thumbnailUrl: string | null }[]
    images: { id: string; name: string; thumbnailUrl: string }[]
    issues: PlanIssue[]
}

/** Resposta de uma edição: o plano lido depois dela, que já pode trazer uma gravação de outra aba. */
export interface PlanEditDto extends CampaignPlanDto {
    /** A revisão que esta edição gravou; a do plano lido pode ser maior. */
    savedRevision: number
}

export interface PlanVersionDto {
    version: number
    kind: PlanVersionKind
    name: string
    createdAt: string
    counts: Partial<Record<PlanKind, number>>
}
/** A versão vem com o que ela cita e com os fatos ligados a ela, para abrir no mesmo mapa. */
export type PlanVersionDetailDto = PlanVersionDto & Pick<CampaignPlanDto, "nodes" | "paths" | "arcs" | "currentNodeId" | "story" | "facts" | "entries" | "scenes" | "images">
