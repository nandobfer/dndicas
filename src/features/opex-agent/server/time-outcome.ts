import { loggerFor } from "@/lib/logger"

const log = loggerFor({ module: "opex-agent" })

type TimeOutcome = "refused" | "error" | "cancelled"

/**
 * Desfecho de um pedido de tempo (DND-176) que não virou rascunho, uma vez por pedido e resultado: insistir no mesmo pedido, ou perder a
 * resposta e reenviar, não soma de novo. Sem a confirmação do banco de que é o primeiro, não conta. Cada tentativa técnica já aparece no consumo de IA. `startedAt`: do envio, em `Date.now()`.
 */
export async function countTimeRequest(campaignId: string, requestId: string, outcome: TimeOutcome | { thrown: unknown }, startedAt?: number): Promise<void> {
    try {
        const { campaignFailure, countCampaign, firstOutcome } = await import("@/features/campaigns/server/telemetry")
        const result = typeof outcome === "string" ? outcome : campaignFailure(outcome.thrown)
        const counted: TimeOutcome = result === "error" || result === "cancelled" ? result : "refused"
        if (await firstOutcome(`time-${counted}`, campaignId, requestId, false)) countCampaign("pacing.improvise", counted, startedAt === undefined ? undefined : (Date.now() - startedAt) / 1000)
    } catch (error) {
        log.warn({ err: error }, "[opex] falha ao contar o pedido de tempo")
    }
}
