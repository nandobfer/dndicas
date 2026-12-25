import { recordAiConsumption as record } from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"
import { countAiCost, countsAiCost } from "@/features/campaigns/server/telemetry"
import { AiConsumption } from "@/lib/db/models/AiConsumption"

/** Provedor/peça de IA do módulo `/ia` da biblioteca `@nandobfer/integracoes` (DND-79): chaveiro, debug e consumo da central. */
export * from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"

/**
 * O registro da biblioteca, com o custo das sessões de Campanhas somado na coleta (DND-108). A biblioteca descarta sem avisar a
 * chave repetida e a gravação que falhou: só conta a linha criada agora, com os valores gravados nela.
 */
export async function recordAiConsumption(input: Parameters<typeof record>[0]) {
    const since = Date.now()
    await record(input)
    if (!countsAiCost(input.origin)) return
    try {
        const saved = await AiConsumption.findOne({ dedupKey: input.dedupKey, createdAt: { $gte: new Date(since) } }, { costUsd: 1, listCost: 1 }).lean()
        if (saved) countAiCost(input.origin, saved.costUsd, saved.listCost?.usd)
    } catch {
        // Sem a leitura, o custo fica só no registro. A geração não pode falhar por causa da coleta.
    }
}
