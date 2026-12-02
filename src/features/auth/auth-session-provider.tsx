"use client"

import * as React from "react"
import { SessionProvider } from "next-auth/react"
import { PerfixProvider } from "@/features/perfix/components/PerfixProvider"
import { useSessionRenewal } from "./session-refresh"

/** Renova o cookie da sessão periodicamente enquanto a tela está aberta (DND-79). */
function SessionRenewal() {
    useSessionRenewal()
    return null
}

export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
    return (
        <SessionProvider refetchOnWindowFocus={false}>
            <SessionRenewal />
            <PerfixProvider>{children}</PerfixProvider>
        </SessionProvider>
    )
}
