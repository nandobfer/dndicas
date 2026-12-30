"use client"

import { useEffect } from "react"
import { useUpdateHold } from "@/features/desktop/update-activity"
import { useCloseGuard } from "@/features/desktop/windows/close-guard"

/** Segura o fechamento da janela da mesa e da página enquanto há texto não salvo. */
export function useUnsavedGuard(dirty: boolean) {
    useUpdateHold("preparation", dirty)
    useEffect(() => {
        if (!dirty) return
        const warn = (event: BeforeUnloadEvent) => event.preventDefault()
        window.addEventListener("beforeunload", warn)
        return () => window.removeEventListener("beforeunload", warn)
    }, [dirty])
    return useCloseGuard(dirty)
}
