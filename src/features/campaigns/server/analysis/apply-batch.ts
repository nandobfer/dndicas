import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { alertLabels, type AnalysisAlert } from "../../analysis/constants"
import { planReviewOf } from "./apply-plan"
import type { BatchResult } from "../../analysis/types"
import { items, type ItemDoc } from "../../models/session-analysis"
import { requireCampaignOwner } from "../access"
import { planSuggestions, proposalDto } from "./proposals"
import { loadRecords } from "./records"
import { reviewItems } from "./review"

/**
 * Aprovação em conjunto (DND-132): cada item vai na própria transação, com a operação derivada do pedido. Uma falha não desfaz as outras,
 * e repetir o pedido só refaz o que ficou. O que pede uma decisão nunca entra.
 */
export const batchCommand = z.strictObject({
    operation: z.uuid(),
    /** `entry`: revisão da entrada que o mestre comparou; `null` para uma entrada nova. */
    items: z.array(z.strictObject({ id: z.uuid(), revision: z.int().positive(), entry: z.int().positive().nullable().default(null) })).min(1).max(200),
})
const BLOCKING: AnalysisAlert[] = ["evidence", "ambiguous", "divergent", "changed", "private"]
/** O diário primeiro: o roteiro se liga ao que ele acabou de receber. */
const ORDER: Partial<Record<ItemDoc["group"], number>> = { wiki: 0, plan: 1 }

export async function applyBatch(id: string, user: string, rid: string, input: z.infer<typeof batchCommand>): Promise<BatchResult> {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const refs = new Map(input.items.map((ref) => [ref.id, ref]))
    const found = (await items().find({ _id: { $in: [...refs.keys()] }, session: rid, campaignId }).toArray()).sort((a, b) => (ORDER[a.group] ?? 2) - (ORDER[b.group] ?? 2) || a.order - b.order)
    const result: BatchResult = { applied: [], left: [...refs.keys()].filter((ref) => !found.some((item) => item._id === ref)).map((ref) => ({ id: ref, reason: "O item não existe mais." })) }
    for (const item of found) {
        const ref = refs.get(item._id)!
        const one = { operation: `${input.operation}:${item._id}`, item: item._id, revision: ref.revision }
        try {
            if (item.group === "state") throw new DomainError(409, "A situação atual vale para o grupo todo e é confirmada à parte.")
            if (item.group === "outside") throw new DomainError(409, "O que ficou fora da história não é aprovado.")
            const records = item.group === "wiki" || item.group === "plan" ? await loadRecords(campaignId, rid) : []
            const alerts = item.group === "wiki" ? proposalDto(item, records).alerts : item.alerts
            const blocked = item.status === "pending" && alerts.find((alert) => BLOCKING.includes(alert))
            if (blocked) throw new DomainError(409, `${alertLabels[blocked]}. Confira esta proposta sozinha.`)
            if (item.group === "wiki") await reviewItems(id, user, rid, { ...one, kind: "apply", entry: ref.entry })
            else if (item.group === "plan") {
                const happened = planReviewOf(item).outcome === "happened"
                const [best] = happened ? planSuggestions(item, await items().find({ session: rid, group: "wiki", status: "approved", applied: { $exists: true } }).toArray(), records) : []
                await reviewItems(id, user, rid, { ...one, kind: "apply-plan", entry: happened ? (best?.entryId ?? "new") : "none" })
            } else await reviewItems(id, user, rid, { operation: one.operation, kind: "approve", items: [{ id: item._id, revision: ref.revision }] })
            result.applied.push(item._id)
        } catch (error) {
            if (!(error instanceof DomainError)) logger.warn({ session: rid, item: item._id }, "Item do lote não gravado.")
            result.left.push({ id: item._id, reason: error instanceof DomainError ? error.message : "Não foi possível salvar. Tente de novo." })
        }
    }
    return result
}
