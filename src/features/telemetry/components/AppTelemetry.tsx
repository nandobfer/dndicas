"use client"

import type { ReactNode } from "react"
import type { TelemetrySettings } from "@nandobfer/integracoes/telemetria"
import { TelemetryProvider, useTelemetryClient } from "@nandobfer/integracoes/telemetria/react"
import { useAuth } from "@/core/hooks/useAuth"
import { TELEMETRY_CLIENT } from "../exit"
import { optedOut } from "../opt-out"

/** Medição das operações do catálogo, só para quem está com a sessão aberta: a rota recusa visitantes. */
export function AppTelemetry({ enabled, sampleRate, children }: TelemetrySettings & { children: ReactNode }) {
    const { isSignedIn } = useAuth()
    const client = useTelemetryClient({
        ...TELEMETRY_CLIENT,
        enabled: enabled && isSignedIn && !optedOut(),
        sampleRate,
    })
    return <TelemetryProvider client={client}>{children}</TelemetryProvider>
}
