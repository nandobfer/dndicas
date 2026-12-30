"use client"

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react"
import type { TelemetrySettings } from "@nandobfer/integracoes/telemetria"
import { TelemetryProvider, useTelemetryClient } from "@nandobfer/integracoes/telemetria/react"
import { useAuth } from "@/core/hooks/useAuth"
import { TELEMETRY_CLIENT } from "../exit"
import { optedOut, watchOptOut } from "../opt-out"

const Publication = createContext<string | null>(null)
/** Implantação que serviu esta página. `null` onde não há destino para os agregados do motor da mesa. */
export const usePublication = () => useContext(Publication)

/** Medição das operações do catálogo, só para quem está com a sessão aberta: a rota recusa visitantes. */
export function AppTelemetry({ enabled, sampleRate, publication = null, children }: TelemetrySettings & { publication?: string | null; children: ReactNode }) {
    const { isSignedIn } = useAuth(),
        out = useSyncExternalStore(watchOptOut, optedOut, () => false)
    // Uma atualização dos dados pode vir da publicação seguinte, mas o código desta página continua o mesmo.
    const [served] = useState(publication)
    const client = useTelemetryClient({
        ...TELEMETRY_CLIENT,
        enabled: enabled && isSignedIn && !out,
        sampleRate,
    })
    return (
        <Publication.Provider value={served}>
            <TelemetryProvider client={client}>{children}</TelemetryProvider>
        </Publication.Provider>
    )
}
