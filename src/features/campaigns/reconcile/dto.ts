import type { JournalAttachmentDto, JournalMentionDto } from "../journal/types"
import type { PlanKind } from "../plan/constants"
import type { StructureFailure } from "../structure/constants"
import type { CostDto } from "../structure/dto"
import type { Hold, ItemState, ReconcileAction, ReconcileRunState, TargetKind } from "./constants"
import type { Fields } from "./patch"
import type { Cause, CauseInfo } from "./types"

/** O que a tela do mestre recebe (DND-134). Módulo puro. */
export type ResourceKind = "map" | "image" | "cast" | "encounter"
export interface ReconcileItemDto {
    state: ItemState
    action: ReconcileAction
    /** O texto que a proposta leu; diferente do de agora, há conflito. */
    base: Fields
    fields: Fields
    edited: boolean
    reason: string
    evidence: string[]
    /** Campos que mudaram depois da proposta. */
    clashes: string[]
    /** O que aconteceu mudou desde a proposta: ela precisa ser refeita. */
    outdated: boolean
    /** Aceito, mas o que sairia junto mudou depois: precisa ser conferido de novo. */
    reopened: boolean
    turn: number
    /** Consequências de arquivar. */
    effects: string[]
}
export interface ReconcileTargetDto {
    id: string
    stamp: string
    kind: TargetKind
    label: string
    title: string
    nodeId: string
    placeId: string
    /** Cena onde está, para ler no contexto. */
    scene: string | null
    /** A cena também é um escopo. */
    sceneId: string | null
    hold: Hold | null
    mine: boolean
    causes: Cause[]
    links: string[]
    resources: ResourceKind[]
    labels: Record<string, string>
    now: Fields
    item: ReconcileItemDto | null
}
export interface ReconcilePlaceDto {
    id: string
    kind: PlanKind
    title: string
    /** Capítulo da sessão. */
    chapter: string
    /** Itens que ainda pedem uma decisão. */
    pending: number
    /** Aceita uma cena ou um encontro reaproveitado. */
    open: boolean
    scenes: { id: string; title: string }[]
}
export interface UndoRowDto {
    /** `<item>:<campo>`, para escolher o que volta. */
    id: string
    title: string
    label: string
    before: string
    after: string
    now: string
}
export interface ReconcileApplicationDto {
    id: string
    kind: "apply" | "reuse"
    at: number
    changes: { id: string; type: "text" | "removed" | "archived" | "settled" | "added"; title: string; label: string; placeId: string; labels: Record<string, string>; before: Fields; after: Fields }[]
    marks: { id: string; marks: string[] }[]
    planVersion: number | null
    sessionVersions: { sessionId: string; version: number }[]
    undone: { at: number; left: number } | null
    undo: {
        stamp: string
        /** Mudanças que voltam sozinhas. */
        back: number
        /** Editado depois: o mestre escolhe. */
        edited: UndoRowDto[]
        /** Já jogado, na mesa ou fora do plano: não muda. */
        stuck: { id: string; title: string; why: string }[]
    } | null
}
export interface ReusableDto {
    from: "shelf" | "plan"
    id: string
    kind: "scene" | "encounter"
    title: string
    place: string
    /** Por que está disponível. */
    why: "archived" | "skipped" | "postponed"
    resources: ResourceKind[]
}
export interface ReconcileRunDto {
    state: ReconcileRunState
    revision: number
    failure: StructureFailure | null
    progress: { done: number; total: number } | null
    /** Itens que ficaram fora da rodada. */
    left: number
    finishedAt: number | null
    available: boolean
    cost: CostDto
    round: CostDto
}
export interface ReconcileDto {
    campaignId: string
    canEdit: boolean
    places: ReconcilePlaceDto[]
    /** Escopo sugerido: a próxima sessão preparada e o capítulo dela. */
    scope: string[]
    causes: CauseInfo[]
    /** Itens com algo pendente e os protegidos. */
    targets: ReconcileTargetDto[]
    /** Conferidos e mantidos pelo mestre: podem ser reabertos. */
    kept: Pick<ReconcileTargetDto, "id" | "stamp" | "label" | "title" | "placeId">[]
    context: { id: string; title: string; placeId: string }[]
    applications: ReconcileApplicationDto[]
    reusable: ReusableDto[]
    /** O que os textos citam, com nome. */
    cited: { entries: JournalMentionDto[]; images: JournalAttachmentDto[]; catalogImages: Record<string, string>; /** Itens do catálogo, por `tipo:id`. */ catalog: Record<string, string>; /** As cenas de cada sessão, para uma forma de descobrir. */ scenes: { id: string; title: string; placeId: string }[] }
    run: ReconcileRunDto
}
