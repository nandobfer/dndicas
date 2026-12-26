import type { CampaignDefaults } from "../format/schema"
import type { PlanSection } from "../plan/constants"
import type { MilestoneBeat } from "../structure/constants"
import { emptyContent, type Clause, type StructureContent, type StructureItem } from "../structure/types"
import type { ChapterAlert, ChapterPace, ChapterPartKind } from "./constants"

/** Quanto o grupo costuma jogar. Sem duração, a tela nunca mostra horas. */
export interface PlanPacing {
    minutes: number | null
    pace: ChapterPace
}
/** O tempo da one-shot que cabe a um capítulo (DND-169), fixado quando a preparação dele começa. Nulo é "o mestre não disse". */
export interface ChapterShot {
    /** O previsto para a aventura inteira. */
    defaults: CampaignDefaults
    sessions: number | null
    /** Minutos de conteúdo, já sem a folga: de uma sessão e do capítulo. */
    session: number | null
    total: number | null
}
export type ChapterPacing = PlanPacing & { oneShot?: ChapterShot }

/** Abordagem de uma situação ou forma de chegar a uma descoberta; `entry` é quem ou o que leva a ela. */
export type PartWay = Clause & { entry: string | null }

/** O conteúdo de um item da estruturação e o que só existe na preparação de um capítulo. */
export interface PartContent extends StructureContent {
    ways: PartWay[]
    /** Blocos: de quem ou do que falam. */
    entry: string | null
    /** Situações e marcos: tempo de mesa em ritmo normal, e quão bom é parar logo depois (0 a 3). */
    minutes: number | null
    stop: number
    /** Missões: principal ou secundária. */
    scope: "main" | "side" | null
    /** Encontros: quem participa. */
    participants: string[]
    /** Situações e marcos da one-shot: essencial, ou só se der tempo, e o momento da aventura. Ausentes no resto. */
    required?: boolean
    beat?: MilestoneBeat | null
}
export const emptyPart = (title: string, order = 0): PartContent => ({ ...emptyContent(title, order), ways: [], entry: null, minutes: null, stop: 1, scope: null, participants: [] })

/**
 * Parte da proposta de um capítulo. O `id` nasce com ela e é o do bloco, do marco ou da entrada do diário depois de aplicada:
 * repetir a aplicação não duplica nada.
 */
export interface ChapterPart extends Pick<StructureItem, "id" | "news" | "status" | "locked" | "target" | "options" | "picked"> {
    kind: ChapterPartKind
    section: PlanSection | null
    machine: PartContent
    edit: Partial<PartContent> | null
    /** Aplicada e a nova preparação trouxe outra versão: só os campos que mudaram. */
    update: Partial<PartContent> | null
    /** O mestre decidiu levar, ou não, a atualização; sem decisão, vai se ele não mexeu no texto aplicado. */
    take?: boolean
    alerts: ChapterAlert[]
    /** Como foi aplicada ao plano pela última vez, para reconhecer o que o mestre mudou lá. */
    last: string | null
}
/** Formas de chegar a uma descoberta que não dependem da mesma pista. */
export const independentWays = (ways: readonly Pick<PartWay, "id" | "entry">[]) => new Set(ways.map((way) => way.entry ?? way.id)).size
export const effectivePart = ({ machine, edit }: Pick<ChapterPart, "machine" | "edit">): PartContent => ({ ...machine, ...edit })
export const updatedPart = (part: Pick<ChapterPart, "machine" | "edit" | "update">): PartContent => ({ ...effectivePart(part), ...part.update })

export interface SessionDraft {
    /** O mesmo da sessão no plano depois de aplicada. */
    id: string
    title: string
    summary: string
    /** Situações e marcos, em ordem. */
    covers: string[]
}
/** `suggested`: calculada; `current`: como está no plano; `mine`: o mestre mexeu e nada a refaz sozinho. */
export interface SessionOption {
    id: string
    origin: "suggested" | "current" | "mine"
    sessions: SessionDraft[]
}
