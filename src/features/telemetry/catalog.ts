import { defineTelemetryCatalog } from "@nandobfer/integracoes/telemetria"
import { PREPARATION_BROWSER_OPERATIONS } from "@/features/campaigns/preparation-telemetry-catalog"
import { CAMPAIGN_BROWSER_OPERATIONS } from "@/features/campaigns/telemetry-catalog"

/**
 * Catálogo único do app: a chave do SDK é uma só, e um segundo catálogo criaria séries concorrentes no mesmo processo.
 * Outra área entra acrescentando a própria lista aqui, dentro da cota de `budget.ts`.
 */
export const TELEMETRY_CATALOG = defineTelemetryCatalog([...CAMPAIGN_BROWSER_OPERATIONS, ...PREPARATION_BROWSER_OPERATIONS])

export type TelemetryOperation = (typeof TELEMETRY_CATALOG.names)[number]
