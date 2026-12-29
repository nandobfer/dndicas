import { useEffect, useRef } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import { usePublication } from "@/features/telemetry/components/AppTelemetry"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import type { TableEngine } from "../engine/measurement"

/** Liga o envio dos agregados do motor enquanto a mesa está aberta. A mesma escolha da telemetria vale aqui, com DNT e GPC. */
export function useEngineTelemetry({ collection }: TableEngine, campaignId: string) {
    const { enabled, sampleRate } = useTelemetry<TelemetryOperation>().settings(),
        publication = usePublication(),
        stop = useRef<() => void>(undefined)
    useEffect(() => {
        // Desligada no meio da mesa: o que já saiu ainda espera o desfecho.
        if (stop.current && !(enabled && sampleRate > 0)) return collection.halt()
        stop.current?.()
        stop.current = collection.start(campaignId, { enabled, sampleRate, publication })
    }, [collection, campaignId, enabled, sampleRate, publication])
    useEffect(
        () => () => {
            stop.current?.()
            stop.current = undefined
        },
        [collection, campaignId],
    )
}
