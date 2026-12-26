import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { logger } from "@/lib/logger"
import { Jobs } from "../../models/media"
import type { PregenAsked } from "../../pregens/types"
import type { PregenSpentDto } from "../../pregens/dto"
import { paidRows } from "../structure/costs"

const EMPTY: PregenSpentDto = { usd: null, unknown: 0, calls: 0 }
function add(a: PregenSpentDto, { usd, unknown, calls }: PregenSpentDto): PregenSpentDto {
    return { usd: usd === null ? a.usd : (a.usd ?? 0) + usd, unknown: a.unknown + unknown, calls: a.calls + calls }
}

/** O gasto de cada lote e de cada personagem (DND-170). O que saiu e não tem preço conta como desconhecido, nunca como zero. */
export async function pregenSpent(campaignId: string, ownerId: string, docs: readonly { _id: string; asked?: PregenAsked[] }[]): Promise<Map<string, PregenSpentDto> | null> {
    if (!docs.length) return new Map()
    try {
        const [texts, jobs] = await Promise.all([
            docs.some((doc) => doc.asked?.length) ? paidRows("campaign-pregens", campaignId) : [],
            Jobs.find({ campaignId, createdBy: ownerId, operation: { $regex: "^pregen:" }, dispatched: true }).select({ operation: 1 }).lean(),
        ])
        const rows = jobs.length ? await AiConsumption.find({ dedupKey: { $in: jobs.map((job) => `campaign-image:${job._id}`) } }).select({ dedupKey: 1, costUsd: 1, "listCost.usd": 1 }).lean() : []
        const prices = new Map(rows.map((row) => [row.dedupKey, row.costUsd ?? row.listCost?.usd ?? null]))
        return new Map(
            docs.map((doc) => {
                const paid = texts.filter((row) => row._id.owner === doc._id)
                const priced = paid.reduce((sum, row) => sum + row.calls - row.unknown, 0)
                const calls = Math.max((doc.asked ?? []).reduce((sum, row) => sum + row.calls, 0), priced)
                let total = add(EMPTY, { usd: priced ? paid.reduce((sum, row) => sum + row.usd, 0) : null, unknown: calls - priced, calls })
                for (const job of jobs) {
                    if (job.operation.split(":")[1] !== doc._id) continue
                    const usd = prices.get(`campaign-image:${job._id}`) ?? null
                    total = add(total, { usd, unknown: usd === null ? 1 : 0, calls: 1 })
                }
                return [doc._id, total] as const
            }),
        )
    } catch (error) {
        // O consumo é informação à parte: sem ele, a revisão abre do mesmo jeito e a tela avisa.
        logger.warn({ module: "campaign-pregens", campaignId, reason: (error as Error)?.name }, "Consumo dos personagens preparados não pôde ser lido.")
        return null
    }
}
