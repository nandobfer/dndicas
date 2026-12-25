import { createTelemetryServer } from "@nandobfer/integracoes/telemetria/server"
import { APP_VERSION } from "@/lib/config/version"
import { TELEMETRY_SERIES_LIMIT } from "../budget"
import { TELEMETRY_CATALOG } from "../catalog"

/** Única instância do app. O estado mora no processo, pela chave: a instrumentação e as rotas do Next somam no mesmo lugar. */
export const telemetry = createTelemetryServer({ catalog: TELEMETRY_CATALOG, key: "dndicas", enabled: false, maxSeries: TELEMETRY_SERIES_LIMIT, release: { version: APP_VERSION } })
