import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import type { CostDto } from "../../structure/dto"

/** Gasto e estimativa do agente "Estruturador de campanhas", comuns à estruturação (DND-128) e à preparação de capítulos (DND-129). */

/** A chave de cada chamada é `<trabalho>:<dono>:<rodada>:<etapa>:…`. */
export interface PaidRow {
    _id: { owner: string | null; round: string | null; stage: string | null }
    usd: number
    unknown: number
    calls: number
}
export const paidRows = (origin: string, campaignId: string) =>
    AiConsumption.aggregate<PaidRow>([
        { $match: { origin, subject: campaignId } },
        { $set: { price: { $ifNull: ["$costUsd", "$listCost.usd"] }, key: { $split: ["$dedupKey", ":"] } } },
        { $group: { _id: { owner: { $arrayElemAt: ["$key", 1] }, round: { $arrayElemAt: ["$key", 2] }, stage: { $arrayElemAt: ["$key", 3] } }, usd: { $sum: "$price" }, unknown: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$price", null] }, null] }, 1, 0] } }, calls: { $sum: 1 } } },
    ])

/** Uma chamada sem preço deixa a soma dela sem valor, nunca zero. */
export const costSum = (list: readonly PaidRow[]): CostDto => ({ usd: list.some((row) => row.unknown) ? null : list.reduce((total, row) => total + row.usd, 0), calls: list.reduce((total, row) => total + row.calls, 0) })

/** O gasto inteiro e, à parte, o da rodada atual por etapa. */
export function costDto<S extends string>(rows: readonly PaidRow[], round: number, order: readonly S[]): { cost: CostDto; round: CostDto & { stages: Partial<Record<S, CostDto>> } } {
    const now = rows.filter((row) => row._id.round === String(round))
    const stages = order.flatMap((stage) => {
        const paid = now.filter((row) => row._id.stage === stage)
        return paid.length ? [[stage, costSum(paid)] as const] : []
    })
    return { cost: costSum(rows), round: { ...costSum(now), stages: Object.fromEntries(stages) as Partial<Record<S, CostDto>> } }
}

/** Chamadas e custo de uma rodada, para o registro dela; sem poder ler o gasto, ele sai sem isso. */
export const roundSpent = (origin: string, campaignId: string, round: number, owner?: string) =>
    paidRows(origin, campaignId)
        .then((rows) => costSum(rows.filter((row) => row._id.round === String(round) && (owner === undefined || row._id.owner === owner))))
        .catch(() => ({}))

export const CHARS_PER_TOKEN = 3.5
/** Custo previsto de cada grupo de pedidos; `null` no que não tem preço conhecido. */
export async function priceOf(settings: { structurer: Pick<CampaignStructurerSettings["structurer"], "provider" | "model"> }, groups: readonly (readonly { input: number; output: number }[])[]): Promise<(number | null)[]> {
    const { provider, model } = settings.structurer
    const unknown = groups.map(() => null)
    if (!provider || !model) return unknown
    try {
        const { createStepPricer } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server")
        const pricer = await createStepPricer({ provider, model, signal: AbortSignal.timeout(5000) })
        const price = ({ input, output }: { input: number; output: number }) => pricer.price({ input, noCache: input, cacheRead: null, cacheWrite: null, output, reasoning: null }, new Date()).usd
        return groups.map((group) => group.map(price).reduce<number | null>((sum, usd) => (sum === null || usd === null ? null : sum + usd), 0))
    } catch {
        return unknown
    }
}
