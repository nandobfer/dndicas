import type { ClientSession } from "mongoose"
import { basisStamp } from "../../coherence/basis"
import { clocks, storyDates, storyTimes, timeSpans } from "../../models/arcs"
import { AtlasJourneys } from "../../models/atlas"
import { JournalEntries } from "../../models/journal"
import { JournalKnowledge } from "../../models/knowledge"
import { reconcileRequests, type ReconcileRequestDoc } from "../../models/reconcile"
import { rewards } from "../../models/rewards"
import type { Affects, Cause } from "../../reconcile/types"
import { loadStory } from "../arcs/source"
import { loadDeliveries, loadEntries, loadJourneys, loadKnowledge } from "../coherence/records"
import { REQUEST, type Loaded } from "./board"

/**
 * Os ajustes que o mestre pediu na verificação de coerência ou na simulação (DND-143). Entram como mais uma causa, com a mesma conferência das
 * divergências, e nunca como algo que aconteceu.
 */
const keyOf = ({ _id }: Pick<ReconcileRequestDoc, "_id">) => `${REQUEST}${_id}`

/** Itens de um pedido que ainda esperam uma decisão. */
export const openTargets = (row: ReconcileRequestDoc, { guards, targets }: Pick<Loaded, "guards" | "targets">): string[] => row.targets.filter((id) => targets.has(id) && !guards.get(id)?.settled.some(({ mark }) => mark.startsWith(`${keyOf(row)}@`)))

export async function withRequests(campaignId: string, loaded: Loaded, affects: Affects, session?: ClientSession): Promise<Affects> {
    const rows = await reconcileRequests().find({ campaignId }, { session }).sort({ at: 1, _id: 1 }).toArray()
    if (!rows.length) return affects
    // Uma leitura de cada vez: a sessão da transação não aceita leituras simultâneas.
    const entries = await loadEntries(campaignId, session)
    const now = { board: loaded.board, entries, knowledge: await loadKnowledge(campaignId, entries, session), deliveries: await loadDeliveries(campaignId, session), journeys: await loadJourneys(campaignId, entries, session), story: await loadStory(campaignId, session) }
    const causes = new Map<string, Cause[]>(affects.causes)
    const info = new Map(affects.info)
    for (const row of rows) {
        const key = keyOf(row)
        const stamp = basisStamp(now, row.basis)
        const mark = `${key}@${stamp}`
        for (const id of row.targets) {
            if (!loaded.targets.has(id)) continue
            // Um pedido já atendido não volta sozinho, mesmo que a base dele mude: a verificação é que conta o que há de novo.
            const settled = loaded.guards.get(id)?.settled.findLast((item) => item.mark.startsWith(`${key}@`))?.mark
            causes.set(id, [...(causes.get(id) ?? []), { key, mark: settled ?? mark, how: "" }])
        }
        info.set(mark, { key, mark, title: row.title, cause: "", effect: "", facts: [], sources: [], request: { id: row._id, from: row.from, text: row.text, aged: stamp !== row.stamp } })
    }
    return { ...affects, causes, info }
}

/** Segura o que justifica os pedidos até a aplicação terminar, como `holdFacts` faz com o que aconteceu. */
export async function holdRequests(campaignId: string, ids: readonly string[], session: ClientSession) {
    if (!ids.length) return
    const basis = (await reconcileRequests().find({ campaignId, _id: { $in: [...ids] } }, { session }).toArray()).flatMap((row) => row.basis)
    const of = (kind: string) => basis.flatMap((place) => (place.kind === kind ? [place.id] : []))
    const [entries, facts, routes, times] = [of("entry"), of("knowledge"), of("journey"), basis.some(({ kind }) => kind === "span" || kind === "date" || kind === "clock")]
    const loose = { session, timestamps: false, strict: false } as const
    for (const change of [{ $set: { holding: 1 } }, { $unset: { holding: 1 } }] as const) {
        if (entries.length) {
            await JournalEntries.updateMany({ campaignId, _id: { $in: entries } }, change, loose)
            await rewards().updateMany({ campaignId }, change as object, { session })
        }
        if (facts.length) await JournalKnowledge.updateMany({ campaignId, _id: { $in: facts } }, change, loose)
        if (routes.length) await AtlasJourneys.updateMany({ campaignId, _id: { $in: routes } }, change, loose)
        if (!times) continue
        await storyTimes().updateOne({ _id: campaignId }, change as object, { session })
        for (const rows of [timeSpans(), storyDates(), clocks()]) await rows.updateMany({ campaignId }, change as object, { session })
    }
}
