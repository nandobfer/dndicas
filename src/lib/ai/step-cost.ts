import { addStepCost, type AiStepCost } from "@nandobfer/integracoes/modules/integrations/ia/ai/provider-cost"

/**
 * Custo dos passos dos loops próprios (Agente Opex, Maddox, Entender com IA) sobre o modelo preparado pela biblioteca
 * `@nandobfer/integracoes` (DND-79): soma o custo e a cobrança (OpenCode Go) de cada passo e devolve, para o
 * `recordAiConsumption`, o custo, a cobrança e a chave do chaveiro que respondeu. Módulo puro (sem SDK): os testes que
 * mockam `stream.ts` continuam medindo o custo.
 */
export interface StepCostMeter {
    add(providerMetadata: unknown): void
    readonly costUsd: number | null
    /** Campos do consumo: `costUsd`, `billing` e `apiKeyId`. */
    consumption(): { costUsd: number | null; billing: AiStepCost["billing"]; apiKeyId: string | null }
}

export function createStepCostMeter(prepared: { takeStepCost(providerMetadata: unknown): AiStepCost | null; apiKeyId?: string | null }): StepCostMeter {
    let total: AiStepCost | null = null
    return {
        add(providerMetadata) {
            total = addStepCost(total, prepared.takeStepCost(providerMetadata))
        },
        get costUsd() {
            return total?.costUsd ?? null
        },
        consumption() {
            return { costUsd: total?.costUsd ?? null, billing: total?.billing ?? null, apiKeyId: prepared.apiKeyId ?? null }
        },
    }
}
