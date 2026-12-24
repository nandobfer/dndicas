import type { ClientSession } from "mongoose"
import { SINGLE_FIELDS, type SingleField } from "../../analysis/contribution"
import { items, type ItemDoc } from "../../models/session-analysis"
import { historyTimeline } from "../history/order"
import { sourceHeads, type AnalysisSource } from "./source"

/**
 * O que as sessões posteriores já mudaram (DND-132). Aprovar uma sessão antiga depois de uma nova não pode desfazer a posse, a situação
 * ou a cronologia que a nova deixou.
 */
export interface Later {
    fields: Map<string, Set<SingleField>>
    /** Entradas que uma sessão posterior pôs na cronologia. */
    timeline: string[]
    /** Campos da situação atual. */
    states: Set<string>
}
export async function laterThan({ id, campaignId, startedAt }: Pick<AnalysisSource, "id" | "campaignId" | "startedAt">, session?: ClientSession): Promise<Later> {
    const rows = await items()
        .find({ campaignId, session: { $ne: id }, $or: [{ "applied.made": { $exists: true } }, { stated: { $exists: true } }] }, { session })
        .project<Pick<ItemDoc, "session" | "section" | "applied" | "stated">>({ session: 1, section: 1, applied: 1, stated: 1 })
        .toArray()
    const heads = await sourceHeads(campaignId, [...new Set(rows.map((row) => row.session))])
    const later: Later = { fields: new Map(), timeline: [], states: new Set() }
    for (const { session, section, applied, stated } of rows) {
        if ((heads.get(session)?.startedAt ?? 0) <= startedAt) continue
        if (stated) later.states.add(section)
        if (!applied?.made) continue
        if (applied.made.timeline) later.timeline.push(applied.entryId)
        const held = later.fields.get(applied.entryId) ?? new Set()
        for (const field of SINGLE_FIELDS) if (applied.made[field]) held.add(field)
        later.fields.set(applied.entryId, held)
    }
    // O que foi importado do histórico (DND-145) de sessões posteriores também já está na cronologia.
    for (const row of await historyTimeline(campaignId, session)) if (row.at > startedAt) later.timeline.push(row.entryId)
    return later
}
