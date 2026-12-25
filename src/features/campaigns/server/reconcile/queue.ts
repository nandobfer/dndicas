import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { RECONCILE_LIMITS as L } from "../../reconcile/constants"
import { inScope } from "../../reconcile/scope"
import type { anotherSchema } from "../../reconcile/schema"
import { reconcileRuns, type ReconcileRunDoc } from "../../models/reconcile"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, measuring } from "../preparation-telemetry"
import type { z } from "zod"
import { inputOf, type View } from "./board"
import { auditReconcile, notifyReconcile } from "./realtime"
import { loadReconcileSource } from "./source"
import { wakeReconcile } from "./wake"

/** Quando a IA propõe ajustes (DND-134): só a pedido do mestre, porque cada rodada é cobrada. */
export const reconcileConflict = () => new DomainError(409, "Isto mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")

const fresh = (campaignId: string, ownerId: string, now: number): ReconcileRunDoc => ({
    _id: campaignId, instance: instance(), ownerId, state: "idle", revision: 0, generation: 0, round: 0, request: { places: [], target: null }, left: 0,
    progress: { done: 0, total: 1 }, operation: "", attempts: 0, next: now, startedAt: now, updatedAt: now,
})

/** Falta uma proposta: não há nenhuma, ou o texto ou o que aconteceu mudou desde a que há. O que o mestre reescreveu não é trocado. */
export const lacks = (view: View) => !view.target.hold && view.pending.length > 0 && (!view.item || (!view.item.edit && view.item.input !== inputOf(view)))

export const within = (scope: ReadonlySet<string>, { target }: Pick<View, "target">) => inScope(scope, { placeId: target.placeId, sceneId: target.scene?.id ?? null })
/** O que a rodada lê, na ordem do plano. O que passar do limite fica para a próxima. */
export function wanted(views: ReadonlyMap<string, View>, places: readonly string[]): { now: View[]; left: number } {
    const chosen = new Set(places)
    const rows = [...views.values()].filter((view) => within(chosen, view) && lacks(view))
    return { now: rows.slice(0, L.items), left: Math.max(0, rows.length - L.items) }
}

async function start(master: Master, revision: number, operation: string, request: ReconcileRunDoc["request"]): Promise<boolean> {
    const { campaignId, userId } = master
    if (!(await structurerAvailability((await loadCampaignStructurer()).settings)).available) throw new DomainError(409, "O Estruturador de campanhas está desligado ou sem conexão.", "AGENT_UNAVAILABLE")
    return ownerTransaction(campaignId, userId, async (viewer, session: ClientSession) => {
        const now = Date.now()
        await reconcileRuns().updateOne({ _id: campaignId }, { $setOnInsert: fresh(campaignId, viewer.ownerId, now) }, { upsert: true, session })
        const run = await reconcileRuns().findOne({ _id: campaignId }, { session })
        if (run!.operation === operation) return false
        // Outro pedido no mesmo ciclo soma os lugares dele e mantém o início.
        const cycle = measuring() ? { cycle: { from: run!.cycle?.from ?? now, places: [...new Set([...(run!.cycle?.places ?? []), ...request.places])] } } : {}
        const saved = await reconcileRuns().updateOne(
            { _id: campaignId, revision, state: { $ne: "running" } },
            { $set: { state: "running", ownerId: viewer.ownerId, instance: instance(), request, operation, left: 0, attempts: 0, next: now, startedAt: now, updatedAt: now, progress: { done: 0, total: 1 }, ...cycle }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { claim: 1, until: 1, failure: 1 } },
            { session },
        )
        if (!saved.matchedCount) throw reconcileConflict()
        return true
    })
}

type Cycle = NonNullable<ReconcileRunDoc["cycle"]>
/** Ainda há o que ajustar nos lugares do ciclo. O fixado e o já jogado não o seguram. */
export const waiting = ({ places }: Cycle, views: Iterable<View>) => {
    const scope = new Set(places)
    return [...views].some((view) => view.pending.length > 0 && !view.target.hold && within(scope, view))
}
/**
 * Encerra o ciclo se foi esta mudança que tirou a última pendência dele (decisão D3 do dono, DND-147). Roda dentro da transação dela, depois de
 * tudo gravado: lê de novo o que a história pede e a preparação, na mesma revisão. `touched`: os itens mudados, como estavam antes. Devolve de
 * quando a quando, para contar depois do commit.
 */
export async function endCycle(campaignId: string, touched: readonly View[], session: ClientSession): Promise<{ from: number; to: number } | null> {
    if (!measuring()) return null
    try {
        const cycle = (await reconcileRuns().findOne({ _id: campaignId }, { session, projection: { cycle: 1 } }))?.cycle
        if (!cycle || !waiting(cycle, touched)) return null
        // Duas janelas podem decidir as duas últimas ao mesmo tempo. Gravar aqui faz uma delas recomeçar e ver a outra.
        await reconcileRuns().updateOne({ _id: campaignId }, { $inc: { "cycle.acts": 1 } }, { session })
        if (waiting(cycle, (await loadReconcileSource(campaignId, session)).views.values())) return null
        await reconcileRuns().updateOne({ _id: campaignId }, { $unset: { cycle: 1 } }, { session })
        return { from: cycle.from, to: Date.now() }
    } catch (error) {
        // O conflito refaz a transação inteira. Qualquer outra falha é só da coleta, e o que o mestre fez continua valendo.
        if ((error as { hasErrorLabel?: (label: string) => boolean }).hasErrorLabel?.("TransientTransactionError")) throw error
        return null
    }
}

/** Com as mesmas entradas, as propostas que já existem são as mesmas: nada é pedido de novo nem cobrado. */
export async function propose(master: Master, revision: number, operation: string, places: string[]) {
    const { views } = await loadReconcileSource(master.campaignId)
    if (!wanted(views, places).now.length) {
        if ([...views.values()].some((view) => within(new Set(places), view) && !view.target.hold && view.pending.length)) return
        throw new DomainError(400, "Não há nada para ajustar neste escopo.", "NOTHING_TO_DO")
    }
    if (!(await start(master, revision, operation, { places, target: null }))) return
    // Vários lugares, uma rodada só.
    countRequest("reconcile.run", 1, places.length > 1 ? "batch" : "one")
    await auditReconcile(master.userId, master.campaignId, { action: "propor", places: places.length })
    await notifyReconcile(master.campaignId, master.userId)
    wakeReconcile()
}

export async function proposeAnother(master: Master, revision: number, operation: string, { item, guidance }: z.output<typeof anotherSchema>) {
    const { views } = await loadReconcileSource(master.campaignId)
    const view = views.get(item.id)
    if ((await reconcileRuns().findOne({ _id: master.campaignId, operation }, { projection: { _id: 1 } }))) return
    if (!view || view.stamp !== item.stamp || view.target.hold || !view.pending.length) throw reconcileConflict()
    if (!(await start(master, revision, operation, { places: [view.target.placeId], target: { id: item.id, guidance } }))) return
    countRequest("reconcile.run", 1)
    await auditReconcile(master.userId, master.campaignId, { action: "pedir-outra" })
    await notifyReconcile(master.campaignId, master.userId)
    wakeReconcile()
}
