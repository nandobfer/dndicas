"use client"

import { useEffect } from "react"
import { useAppSession } from "@/features/perfix/components/PerfixProvider"
import { forgetMaps } from "../map-cache"

/** Outra conta neste aplicativo, inclusive uma simulada, apaga os mapas da anterior. Sessão não conferida não apaga nada. */
export function DesktopIdentity() {
    const { session, isLoaded } = useAppSession()
    const account = isLoaded ? session?.user.id : undefined
    useEffect(() => {
        if (account) void forgetMaps({ kind: "others", account })
    }, [account])
    return null
}
