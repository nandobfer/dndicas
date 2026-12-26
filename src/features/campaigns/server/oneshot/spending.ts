import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { logger } from "@/lib/logger"
import { versions } from "../../models/materials"

/**
 * O que a IA já cobrou da campanha desde que a rodada começou (DND-174). Texto usa a campanha como assunto; imagem e mapa, a campanha e o
 * trabalho; a leitura de material, a versão lida. O que o mestre gerou à mão no mesmo período também conta.
 */
export interface OneShotSpending {
    /** Cobrado ou, sem isso, o preço de tabela. */
    usd: number
    /** Respostas sem nenhum preço. */
    unknown: number
    charged: number
    estimated: number
    /** Respostas sem custo cobrado. */
    uncharged: number
}
const NOTHING: OneShotSpending = { usd: 0, unknown: 0, charged: 0, estimated: 0, uncharged: 0 }

export async function spentSince(campaignId: string, since: number): Promise<OneShotSpending> {
    const read = await versions().find({ campaignId }, { projection: { _id: 1 } }).toArray()
    const missing = (field: string) => ({ $sum: { $cond: [{ $eq: [{ $ifNull: [field, null] }, null] }, 1, 0] } })
    const [row] = await AiConsumption.aggregate<OneShotSpending>([
        { $match: { createdAt: { $gte: new Date(since) }, origin: { $regex: "^campaign-" }, $or: [{ subject: campaignId }, { subject: { $regex: `^${campaignId}/` } }, { subject: { $in: read.map((doc) => doc._id) } }] } },
        { $set: { price: { $ifNull: ["$costUsd", "$listCost.usd"] } } },
        { $group: { _id: null, usd: { $sum: "$price" }, unknown: missing("$price"), charged: { $sum: "$costUsd" }, estimated: { $sum: "$listCost.usd" }, uncharged: missing("$costUsd") } },
        { $project: { _id: 0 } },
    ])
    return row ?? NOTHING
}
/** Para a tela: sem poder ler o consumo, o resto abre do mesmo jeito e o gasto aparece como desconhecido. */
export const spentOrUnknown = (campaignId: string, since: number) =>
    spentSince(campaignId, since).catch((error: unknown): OneShotSpending => {
        logger.warn({ module: "campaign-oneshot", campaignId, reason: (error as Error)?.name }, "Consumo da one-shot não pôde ser lido.")
        return { ...NOTHING, unknown: 1 }
    })
