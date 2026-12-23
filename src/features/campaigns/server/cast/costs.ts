import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { logger } from "@/lib/logger"
import type { CastSpentDto } from "../../cast/dto"
import type { CastMemberDoc } from "../../models/cast"
import { Jobs } from "../../models/media"
import { paidRows } from "../structure/costs"

/**
 * O que cada participante já gastou, por etapa e por tentativa (DND-135). O registro de consumo só existe quando o provedor respondeu:
 * o pedido que saiu e não tem registro, ou não tem preço, conta como desconhecido, nunca como zero.
 */
export async function castSpent(campaignId: string, members: readonly CastMemberDoc[]): Promise<Map<string, CastSpentDto[]> | null> {
    try {
        const [texts, images] = await Promise.all([members.some((doc) => doc.asked?.length) ? paidRows("campaign-cast", campaignId) : [], imagesOf(campaignId, members)])
        return new Map(
            members.map((doc) => {
                const sheets = (doc.asked ?? []).map(({ round, calls }): CastSpentDto => {
                    const paid = texts.filter((row) => row._id.owner === doc._id && row._id.round === String(round))
                    const priced = paid.reduce((sum, row) => sum + row.calls - row.unknown, 0)
                    return { stage: "sheet", attempt: round, usd: priced ? paid.reduce((sum, row) => sum + row.usd, 0) : null, unknown: Math.max(0, calls - priced) }
                })
                return [doc._id, [...sheets, ...(images.get(doc._id) ?? [])].sort((a, b) => b.stage.localeCompare(a.stage) || a.attempt - b.attempt)] as const
            }),
        )
    } catch (error) {
        // O consumo é informação à parte: sem ele, o elenco abre do mesmo jeito e a tela avisa.
        logger.warn({ module: "campaign-cast", campaignId, reason: (error as Error)?.name }, "Consumo do elenco não pôde ser lido.")
        return null
    }
}

async function imagesOf(campaignId: string, members: readonly CastMemberDoc[]) {
    const out = new Map<string, CastSpentDto[]>()
    const owners = [...new Set(members.map((doc) => doc.ownerId))]
    const jobs = await Jobs.find({ campaignId, createdBy: { $in: owners }, operation: { $regex: "^cast:" }, dispatched: true }).select({ operation: 1 }).lean()
    if (!jobs.length) return out
    const rows = await AiConsumption.find({ dedupKey: { $in: jobs.map((job) => `campaign-image:${job._id}`) } }).select({ dedupKey: 1, costUsd: 1, "listCost.usd": 1 }).lean()
    const prices = new Map(rows.map((row) => [row.dedupKey, row.costUsd ?? row.listCost?.usd ?? null]))
    for (const job of jobs) {
        const [, id, attempt] = job.operation.split(":")
        const usd = prices.get(`campaign-image:${job._id}`) ?? null
        out.set(id!, [...(out.get(id!) ?? []), { stage: "image", attempt: Number(attempt), usd, unknown: usd === null ? 1 : 0 }])
    }
    return out
}
