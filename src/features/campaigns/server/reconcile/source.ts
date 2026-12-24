import type { ClientSession } from "mongoose"
import { detectDivergences } from "../../divergence/detect"
import type { DivergenceResult, FactSource } from "../../divergence/types"
import { JournalEntries } from "../../models/journal"
import { JournalMoments } from "../../models/journal-moments"
import { plays } from "../../models/plays"
import { reconcileGuards } from "../../models/reconcile"
import { items } from "../../models/session-analysis"
import { affectsOf, preparedSessions, reach } from "../../reconcile/scope"
import type { Affects } from "../../reconcile/types"
import { holdDivergences } from "../divergence/hold"
import { loadDivergenceSource, type DivergenceSource } from "../divergence/source"
import { withRequests } from "./requests"
import { loadBoard, viewsOf, type Loaded, type View } from "./board"

/** O que a história pede da preparação (DND-134): a comparação de agora, os itens que ela alcança e o que já se decidiu. Só lê. */
export interface ReconcileSource extends Loaded {
    source: DivergenceSource
    result: DivergenceResult
    affects: Affects
    sessions: Set<string>
    views: Map<string, View>
}
/** Com `session`, os fatos e a preparação são da mesma revisão. */
export async function loadReconcileSource(campaignId: string, session?: ClientSession): Promise<ReconcileSource> {
    const [source, loaded] = session ? [await loadDivergenceSource(campaignId, session), await loadBoard(campaignId, session)] : await Promise.all([loadDivergenceSource(campaignId), loadBoard(campaignId)])
    const result = detectDivergences(source)
    const sessions = preparedSessions(loaded.board)
    const affects = await withRequests(campaignId, loaded, affectsOf(source, result.divergences, loaded.targets, sessions), session)
    return { ...loaded, source, result, affects, sessions, views: viewsOf(loaded, affects) }
}

/**
 * Segura os fatos que justificam uma aplicação, e o que se decidiu sobre eles, até ela terminar. A transação lê uma foto do banco: sem isto, uma correção gravada depois da
 * foto passaria despercebida. Marcar e desmarcar deixa o documento idêntico, mas conta como escrita: a correção espera, ou a aplicação
 * recomeça e lê o fato novo.
 */
export async function holdFacts(campaignId: string, sources: readonly FactSource[], session: ClientSession) {
    const ids = (key: "playId" | "itemId" | "entryId") => [...new Set(sources.flatMap((row) => row[key] ?? []))]
    const [played, reviewed, entries] = [ids("playId"), ids("itemId"), ids("entryId")]
    await holdDivergences(campaignId, session)
    const loose = { session, timestamps: false, strict: false } as const
    for (const change of [{ $set: { holding: 1 } }, { $unset: { holding: 1 } }] as const) {
        if (played.length) await plays().updateMany({ campaignId, _id: { $in: played } }, change as object, { session })
        if (reviewed.length) await items().updateMany({ campaignId, _id: { $in: reviewed } }, change as object, { session })
        if (!entries.length) continue
        await JournalEntries.updateMany({ campaignId, _id: { $in: entries } }, change, loose)
        await JournalMoments.updateMany({ campaignId, entryId: { $in: entries } }, change, loose)
    }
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
