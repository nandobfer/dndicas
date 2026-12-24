import { detectDivergences } from "../../divergence/detect"
import type { DivergenceResult } from "../../divergence/types"
import { reconcileGuards } from "../../models/reconcile"
import { affectsOf, preparedSessions, reach } from "../../reconcile/scope"
import type { Affects } from "../../reconcile/types"
import { loadDivergenceSource, type DivergenceSource } from "../divergence/source"
import { loadBoard, viewsOf, type Loaded, type View } from "./board"

/** O que a história pede da preparação (DND-134): a comparação de agora, os itens que ela alcança e o que já se decidiu. Só lê. */
export interface ReconcileSource extends Loaded {
    source: DivergenceSource
    result: DivergenceResult
    affects: Affects
    sessions: Set<string>
    views: Map<string, View>
}
export async function loadReconcileSource(campaignId: string): Promise<ReconcileSource> {
    const [source, loaded] = await Promise.all([loadDivergenceSource(campaignId), loadBoard(campaignId)])
    const result = detectDivergences(source)
    const sessions = preparedSessions(loaded.board)
    const affects = affectsOf(source, result.divergences, loaded.targets, sessions)
    return { ...loaded, source, result, affects, sessions, views: viewsOf(loaded, affects) }
}

/**
 * Tira da conta da comparação o que o mestre já tratou: tudo o que o item tem de ajustável foi conferido ou ajustado para aquele fato,
 * ou está protegido. Se o fato mudar, volta a contar.
 */
export async function withHandled(source: DivergenceSource, result: DivergenceResult): Promise<DivergenceResult> {
    if (!(await reconcileGuards().findOne({ campaignId: source.campaignId }, { projection: { _id: 1 } }))) return result
    const loaded = await loadBoard(source.campaignId)
    const views = viewsOf(loaded, affectsOf(source, result.divergences, loaded.targets, preparedSessions(loaded.board)))
    const all = [...loaded.targets.values()]
    return {
        ...result,
        divergences: result.divergences.map((divergence) => ({
            ...divergence,
            affected: divergence.affected.map((row) => {
                if (row.impact !== "review") return row
                const own = reach(all, row.unitId, divergence.entryId).filter(({ hold }) => hold === null || hold === "protected")
                const done = own.length > 0 && own.every((target) => target.hold === "protected" || !views.get(target.id)!.pending.some((cause) => cause.key === divergence.key))
                return done ? { ...row, handled: true } : row
            }),
        })),
    }
}
