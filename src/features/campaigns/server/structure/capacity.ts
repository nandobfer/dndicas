import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { structurerWindow } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { CHARS_PER_TOKEN } from "./costs"
import { StageError } from "./job"

/**
 * Quanto cabe em cada pedido (DND-161). O limite vale por pedido, nunca para o total: o que não cabe vira outro pedido. Fica guardado
 * na rodada, para que a retomada divida do mesmo jeito mesmo sem o catálogo de modelos.
 */
export interface Budget {
    provider: string | null
    model: string | null
    /** Máximo de resposta configurado no agente, em tokens. */
    output: number | null
    /** Caracteres de um pedido inteiro, já sem a reserva da resposta. */
    total: number
    /** Caracteres de fatos num pedido de consolidação e num pedido menor. */
    facts: number
    share: number
    /** Fatos por pedido: a resposta cresce com eles. */
    count: number
}

/** Janela suposta quando o provedor não informa a do modelo, e o que ela deixa para a resposta. */
const UNKNOWN = 64_000
const RESERVE = 16_000
/** Tetos: janela maior não aumenta o pedido, por causa da resposta e do tempo-limite. */
const TOTAL = 300_000
const FACTS = 120_000
const SHARE = 45_000
const COUNT = 250
/** O tamanho em tokens é uma estimativa. */
const MARGIN = 0.9
/** Tokens de resposta por fato num pedido de levantamento. */
const PER_FACT = 60

export function budgetFor({ provider, model, output, window }: Pick<Budget, "provider" | "model" | "output"> & { window: number | null }): Budget {
    const tokens = window ?? UNKNOWN
    const total = Math.min(TOTAL, Math.floor((tokens - Math.min(output ?? RESERVE, tokens / 2)) * MARGIN * CHARS_PER_TOKEN))
    return { provider, model, output, total, facts: Math.min(FACTS, Math.floor(total * 0.6)), share: Math.min(SHARE, Math.floor(total * 0.35)), count: output ? Math.min(COUNT, Math.max(20, Math.floor(output / PER_FACT))) : COUNT }
}

/** O orçamento guardado vale enquanto o modelo for o mesmo. */
export async function settleBudget(saved: Budget | undefined, settings: CampaignStructurerSettings): Promise<Budget> {
    const agent = settings.structurer
    const now = { provider: agent.provider || null, model: agent.model || null, output: agent.maxOutputTokens ?? null }
    if (saved && saved.provider === now.provider && saved.model === now.model && saved.output === now.output) return saved
    const window = await Promise.resolve()
        .then(() => structurerWindow(settings))
        .catch(() => {
            logger.warn({ module: "campaign-structure" }, "Catálogo de modelos indisponível: a preparação usa o tamanho de pedido conservador.")
            return null
        })
    return budgetFor({ ...now, window })
}

/** Menor espaço em que ainda dá para levar fatos num pedido. */
const LEAST = 2000
/** O que sobra para fatos num pedido que já leva estes textos. */
export function roomFor(budget: Budget, cap: number, ...fixed: string[]): number {
    const room = Math.min(cap, budget.total - fixed.reduce((sum, text) => sum + text.length, 0) - 500)
    if (room < LEAST) throw new StageError("size", true)
    return room
}
