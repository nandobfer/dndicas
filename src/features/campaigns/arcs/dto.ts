import type { JournalMentionDto } from "../journal/types"
import type { PlanArc, PlanArcStep } from "../plan/schema"
import type { PlayWhen } from "../play/when"
import type { StructureFailure } from "../structure/constants"
import type { CostDto } from "../structure/dto"
import type { StoryCalendar } from "./calendar"
import type { ArcKind, ArcOutcome, ArcRunState, ArcStage } from "./constants"
import type { ClockEvent } from "./clocks"
import type { Clock, Proposal, StoryDate, StoryMove, TimeSpan } from "./types"

/** O que a área "Arcos e tempo" recebe (DND-141). Só o mestre lê. Módulo puro. */
export type ArcStepDto = PlanArcStep & {
    reached: boolean
    /** A entrada que comprova, marcada à mão ou ao aceitar um movimento. */
    factId: string | null
    /** Marcado aqui, e não pela ligação do plano: pode ser desmarcado. */
    marked: boolean
}
export type ArcDto = Required<Omit<PlanArc, "steps" | "kind">> & {
    kind: ArcKind
    steps: ArcStepDto[]
    ending: { moveId: string; outcome: ArcOutcome; note: string; entryId: string | null; at: number } | null
    /** Partidas desde a última vez que algo mexeu nele; nulo quando não está parado. */
    idle: number | null
    /** Itens do plano que fazem parte dele. */
    items: number
}
/** `events`: as decisões que valem, para a tela fazer a mesma conta do servidor ao escolher várias propostas. */
export type ClockDto = Clock & { value: number; completedAt: number | null; events: ClockEvent[] }
/** `version`: o que o mestre viu. Decidir leva a versão, e o servidor recusa se a conta, a evidência ou o efeito mudaram. */
export type ProposalDto = Proposal & { version: string }
export type SpanDto = TimeSpan & { from: number; to: number }
export interface StoryPlayDto {
    id: string
    title: string
    startedAt: number
    when?: PlayWhen
}
export interface ArcRunDto {
    state: ArcRunState
    revision: number
    auto: boolean
    failure: StructureFailure | null
    progress: { stage: ArcStage; done: number; total: number } | null
    finishedAt: number | null
    /** Há algo que a IA ainda não leu ou não conseguiu confirmar. */
    pending: boolean
    available: boolean
    cost: CostDto
}
export interface ArcsDto {
    campaignId: string
    canEdit: boolean
    planRevision: number
    calendar: { value: StoryCalendar | null; revision: number }
    /** Horas desde o começo da campanha, só com o tempo confirmado. */
    now: number
    arcs: ArcDto[]
    clocks: ClockDto[]
    spans: SpanDto[]
    dates: StoryDate[]
    proposals: ProposalDto[]
    /** As últimas decisões, da mais nova para a mais antiga, com as desfeitas. */
    moves: StoryMove[]
    /** Entradas do diário citadas em qualquer parte. */
    entries: JournalMentionDto[]
    /** Itens do plano citados pelos marcos e pelas datas. */
    nodes: { id: string; title: string }[]
    plays: StoryPlayDto[]
    routes: { id: string; name: string }[]
    ideas: { arcId: string; items: { id: string; text: string }[] }[]
    run: ArcRunDto
}
