import type { PlanKind } from "../plan/constants"
import type { SceneMark } from "../play/constants"

/** O que a sessão fez com o roteiro (DND-132). Falta de evidência é "Sem registro", nunca "não aconteceu". Módulo puro. */
export const planOutcomes = { happened: "Aconteceu", postponed: "Adiada", skipped: "Pulada", improvised: "Improviso", unknown: "Sem registro" } as const
export type PlanOutcome = keyof typeof planOutcomes

export type PlanReviewContent = {
    /** Item do plano; `null` no improviso. */
    nodeId: string | null
    kind: PlanKind | null
    title: string
    outcome: PlanOutcome
    /** O que aconteceu, segundo as fontes; vazio quando só há a marca do Escudo ou nada. */
    text: string
    /** Resultado que o mestre marcou no Escudo, sem IA. */
    marked: boolean
}

const OUTCOME_OF_MARK: Record<SceneMark, PlanOutcome> = { done: "happened", postponed: "postponed", skipped: "skipped" }
/** Só estes resultados têm uma marca no Escudo. */
export const MARK_OF_OUTCOME: Partial<Record<PlanOutcome, SceneMark>> = { happened: "done", postponed: "postponed", skipped: "skipped" }
export const outcomeOfMark = (mark: SceneMark) => OUTCOME_OF_MARK[mark]
