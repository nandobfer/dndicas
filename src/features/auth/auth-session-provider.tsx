"use client"

import * as React from "react"
import { SessionProvider } from "next-auth/react"
import { PerfixProvider } from "@/features/perfix/components/PerfixProvider"
import { SESSION_REFETCH_INTERVAL_SECONDS } from "./session-refresh"

export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
    return (
        <SessionProvider refetchOnWindowFocus={false} refetchInterval={SESSION_REFETCH_INTERVAL_SECONDS}>
            <PerfixProvider>{children}</PerfixProvider>
        </SessionProvider>
    )
}
