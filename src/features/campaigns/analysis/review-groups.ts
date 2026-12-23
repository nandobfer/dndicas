import type { JournalVisibilityMode } from "../journal/constants"
import { alertLabels, BLOCKING_ALERTS } from "./constants"
import type { AnalysisItem } from "./types"
import { wikiGroupOf } from "./wiki"

/** Os grupos da revisão da partida (DND-132) e o que cabe na aprovação em conjunto. Módulo puro. */
export const reviewGroups = { story: "História", plan: "Roteiro", world: "Mundo", state: "Situação atual", outside: "Fora da história" } as const
export type ReviewGroup = keyof typeof reviewGroups
export const REVIEW_GROUPS = Object.keys(reviewGroups) as ReviewGroup[]

export function reviewGroupOf(item: Pick<AnalysisItem, "group" | "proposal">): ReviewGroup {
    if (item.group === "wiki") return item.proposal && wikiGroupOf(item.proposal.kind) !== "story" ? "world" : "story"
    return item.group === "plan" || item.group === "state" || item.group === "outside" ? item.group : "story"
}

/** Vai com a publicação da análise; o resto grava na campanha ao ser aprovado. */
export const isPublishable = ({ group }: Pick<AnalysisItem, "group">) => group === "recap" || group === "analysis" || group === "feat" || group === "highlight"

/** Por que um item pendente não entra na aprovação em conjunto; `null` quando entra. */
export function batchRefusal(item: AnalysisItem): string | null {
    if (item.group === "state") return "Vale para o grupo todo e é confirmada à parte."
    if (item.group === "outside") return "Ficou fora da história."
    if (item.proposal?.applied && !item.proposal.applied.intact) return item.proposal.applied.unknown ? "O trecho pode ter sido escrito por você." : "O trecho mudou no diário."
    const alert = item.review?.alerts.find((name) => BLOCKING_ALERTS.includes(name))
    return alert ? `${alertLabels[alert]}.` : null
}

/** Quem passa a ler com a aprovação em conjunto; `null`: a entrada já existe e mantém quem a vê. */
export function audienceOf(item: AnalysisItem): { mode: JournalVisibilityMode; memberIds: string[] } | null {
    if (item.proposal?.current) return item.proposal.current.visibility === "members" ? null : { mode: item.proposal.current.visibility, memberIds: [] }
    if (item.plan?.outcome === "happened" && (item.plan.entryId || item.plan.suggestions.length)) return null
    if (item.plan && item.plan.outcome !== "happened") return { mode: "master", memberIds: [] }
    return item.review?.visibility ?? { mode: "master", memberIds: [] }
}
export const nameOf = ({ proposal, content }: Pick<AnalysisItem, "proposal" | "content">) => proposal?.title || content.title || content.about || content.text?.slice(0, 60) || "Item"
