import type { Divergence, VerdictDecision } from "./types"

/** O que o mestre decidiu sobre cada divergência (DND-133). Sobrevive ao recálculo pela identidade dela. Módulo puro. */
export function applyVerdicts(divergences: readonly Divergence[], decisions: readonly VerdictDecision[]): Divergence[] {
    const byKey = new Map(decisions.map((row) => [row.key, row]))
    return divergences.map((divergence) => {
        const decision = byKey.get(divergence.key)
        // O caminho reconhecido e o falso positivo continuam no histórico, sem pedir nada à preparação.
        if (!decision?.verdict) return decision ? { ...divergence, revision: decision.revision } : divergence
        return { ...divergence, verdict: decision.verdict, changed: decision.stamp !== divergence.stamp, revision: decision.revision, impact: "none", affected: [] }
    })
}

export interface DivergenceSummary {
    /** Mudanças de rumo que valem, sem as descartadas. */
    turns: number
    /** Itens preparados que podem precisar de revisão, cada um uma vez. */
    review: number
}
export function summaryOf(divergences: readonly Pick<Divergence, "verdict" | "affected">[]): DivergenceSummary {
    const kept = divergences.filter((row) => row.verdict !== "dismissed")
    return { turns: kept.length, review: new Set(kept.flatMap((row) => row.affected.flatMap((item) => (item.impact === "review" && !item.handled ? [item.unitId] : [])))).size }
}
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
export const summaryText = ({ turns, review }: DivergenceSummary) =>
    [plural(turns, "mudança de rumo", "mudanças de rumo"), ...(review ? [plural(review, "preparação pode precisar de revisão", "preparações podem precisar de revisão")] : [])].join(" · ")
