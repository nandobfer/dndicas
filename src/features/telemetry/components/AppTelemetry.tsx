"use client"

import type { ReactNode } from "react"
import type { TelemetrySettings } from "@nandobfer/integracoes/telemetria"
import { TelemetryProvider, useTelemetryClient } from "@nandobfer/integracoes/telemetria/react"
import { useAuth } from "@/core/hooks/useAuth"
import { withBasePath } from "@/lib/base-path"
import { APP_VERSION } from "@/lib/config/version"
import { TELEMETRY_CATALOG } from "../catalog"

/** Do Not Track e Global Privacy Control desligam a coleta neste navegador. */
function optedOut() {
    if (typeof navigator === "undefined") return false
    return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
}

/** Medição das operações do catálogo, só para quem está com a sessão aberta: a rota recusa visitantes. */
export function AppTelemetry({ enabled, sampleRate, children }: TelemetrySettings & { children: ReactNode }) {
    const { isSignedIn } = useAuth()
    const client = useTelemetryClient({
        catalog: TELEMETRY_CATALOG,
        endpoint: withBasePath("/api/telemetry"),
        enabled: enabled && isSignedIn && !optedOut(),
        sampleRate,
        release: { version: APP_VERSION },
    })
    return <TelemetryProvider client={client}>{children}</TelemetryProvider>
}
