"use client"

import { useContext, useEffect, useLayoutEffect, useState } from "react"
import { PreparationCloseGuard } from "../table/PreparationWindow"
import { useUpdateHold } from "@/features/desktop/update-activity"

/**
 * Segura o fechamento da janela da mesa e da página enquanto há texto não salvo. Devolve o fechamento à espera da resposta do
 * mestre. As áreas ficam montadas juntas: cada uma pergunta pelo seu texto antes de deixar fechar.
 */
export function useUnsavedGuard(dirty: boolean) {
    const [leaving, setLeaving] = useState<(() => void) | null>(null)
    useUpdateHold("preparation", dirty)
    const guard = useContext(PreparationCloseGuard)
    useLayoutEffect(() => {
        if (!guard || !dirty) return
        const before = guard.current
        let active = true
        const hold = (close: () => void) => {
            const next = () => (before ? before(close) : close())
            if (active) setLeaving(() => next)
            else next()
        }
        guard.current = hold
        return () => {
            active = false
            if (guard.current === hold) guard.current = before
        }
    }, [guard, dirty])
    useEffect(() => {
        if (!dirty) return
        const warn = (event: BeforeUnloadEvent) => event.preventDefault()
        window.addEventListener("beforeunload", warn)
        return () => window.removeEventListener("beforeunload", warn)
    }, [dirty])
    return [leaving, setLeaving] as const
}
