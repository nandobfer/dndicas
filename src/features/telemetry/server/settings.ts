import type { TelemetryEnvironment, TelemetrySettings } from "@nandobfer/integracoes/telemetria"
import { telemetrySettingsOf } from "@nandobfer/integracoes/telemetria/integration"
import { getIntegrationConfig } from "@/lib/integrations/config"
import { isProductionDeployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { setDetail } from "./detail"
import { epicDiagnostics } from "./epic-diagnostics"
import { telemetry } from "./telemetry"
import { seedPreparationSeries } from "@/features/campaigns/server/preparation-telemetry"
import { seedCampaignSeries } from "@/features/campaigns/server/telemetry"

const SYNC_MS = 30_000
const OFF: TelemetrySettings = { enabled: false, sampleRate: 1 }

export function telemetryEnvironment(): TelemetryEnvironment {
    if (isProductionDeployment()) return "production"
    return process.env.OPEX_PREVIEW === "1" ? "preview" : "development"
}

/** Aplica a configuração salva neste processo. Sem conseguir lê-la, vale a última conhecida (no boot, desligada). */
export async function syncTelemetry(): Promise<TelemetrySettings> {
    try {
        const config = await getIntegrationConfig("telemetria"),
            next = telemetrySettingsOf(config, telemetryEnvironment())
        const wasEnabled = telemetry.settings().enabled
        telemetry.configure(next)
        setDetail(config.productionDetailEnabled === true)
        epicDiagnostics()?.observe()
        if (next.enabled && !wasEnabled) {
            seedCampaignSeries()
            seedPreparationSeries()
        }
        return next
    } catch (error) {
        logger.warn({ reason: (error as Error)?.name }, "[telemetria] Configuração indisponível")
        return telemetry.settings() ?? OFF
    }
}

/** O dndicas lê os totais só pelo Prometheus: os resumos por hora do SDK são descartados para não ocupar memória. */
export function startTelemetry() {
    const cycle = () => {
        telemetry.drain()
        void syncTelemetry()
    }
    cycle()
    setInterval(cycle, SYNC_MS).unref()
}
