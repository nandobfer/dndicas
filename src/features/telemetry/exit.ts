import { createTelemetryClient, type TelemetryClient } from "@nandobfer/integracoes/telemetria/browser"
import { withBasePath } from "@/lib/base-path"
import { APP_VERSION } from "@/lib/config/version"
import { TELEMETRY_CATALOG, type TelemetryOperation } from "./catalog"

/** O que todo cliente desta aba tem em comum. */
export const TELEMETRY_CLIENT = { catalog: TELEMETRY_CATALOG, endpoint: withBasePath("/api/telemetry"), release: { version: APP_VERSION } }

/**
 * Envia já, com `keepalive`, uma medição que só ficou pronta com a página fechando ou oculta. O cliente da aba não serve: ele envia ao ocultar,
 * antes disto, e com um lote no ar não começa outro. Soltar um cliente é como o SDK pede o envio de saída, e
 * desligá-lo com o lote já no ar é o que impede novas tentativas: esta é uma só.
 */
export function recordLast(client: Pick<TelemetryClient<TelemetryOperation>, "settings">, ...sample: Parameters<TelemetryClient<TelemetryOperation>["record"]>) {
    const last = createTelemetryClient({ ...TELEMETRY_CLIENT, ...client.settings() })
    last.record(...sample)
    last.attach()()
    last.configure({ enabled: false })
}
