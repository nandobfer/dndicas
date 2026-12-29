import { useEffect } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import type { TableEngine } from "../engine/measurement"

/** Liga o envio dos agregados do motor enquanto a mesa está aberta. A mesma escolha da telemetria vale aqui, com DNT e GPC. */
export function useEngineTelemetry({ collection }: TableEngine, campaignId: string) {
    const { enabled, sampleRate } = useTelemetry<TelemetryOperation>().settings()
    useEffect(() => collection.start(campaignId, { enabled, sampleRate }), [collection, campaignId, enabled, sampleRate])
}
