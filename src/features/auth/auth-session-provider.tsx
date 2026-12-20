"use client"

import * as React from "react"
import { SessionProvider } from "next-auth/react"
import { BASE_PATH, withBasePath } from "@/lib/base-path"
import { PerfixProvider } from "@/features/perfix/components/PerfixProvider"
import { useSessionRenewal } from "./session-refresh"

/** Renova o cookie da sessão periodicamente enquanto a tela está aberta (DND-79). */
function SessionRenewal() {
    useSessionRenewal()
    return null
}

export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
    return (
        <SessionProvider basePath={BASE_PATH ? withBasePath('/api/auth') : undefined} refetchOnWindowFocus={false}>
            <SessionRenewal />
            <PerfixProvider>{children}</PerfixProvider>
        </SessionProvider>
    )
}
