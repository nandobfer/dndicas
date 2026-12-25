import { recordAiConsumption as record } from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"
import { countPreparationAi } from "@/features/campaigns/server/preparation-telemetry"
import { countAiUsage } from "@/features/campaigns/server/telemetry"
import { insertedBy } from "./consumption-insert"

/** Provedor/peça de IA do módulo `/ia` da biblioteca `@nandobfer/integracoes` (DND-79): chaveiro, debug e consumo da central. */
export * from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"

/**
 * O registro da biblioteca, com o consumo das sessões (DND-108) e da Preparação (DND-147) somado na coleta. A biblioteca descarta sem avisar a
 * chave repetida e a gravação que falhou: só conta quem criou a linha, mesmo com duas chamadas simultâneas para a mesma chave.
 */
export async function recordAiConsumption(input: Parameters<typeof record>[0]) {
    if (!(await insertedBy(() => record(input)))) return
    const usage = { charged: input.costUsd, estimated: input.listCost?.usd, input: input.inputTokens, output: input.outputTokens }
    countAiUsage(input.origin, usage)
    countPreparationAi(input.origin, usage)
}
