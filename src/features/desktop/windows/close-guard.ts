import { createContext, useContext, useLayoutEffect, useState, type RefObject } from "react"

/** Recebe o fechamento já decidido e só o executa quando nada do que foi escrito se perde sem querer. */
export type CloseGuard = (close: () => void) => void
/** Da janela que envolve o conteúdo. Quem tem texto por salvar põe aqui a própria pergunta. */
export const CloseGuardContext = createContext<RefObject<CloseGuard | null> | null>(null)

/**
 * Segura o fechamento da janela enquanto há texto não salvo. Devolve o fechamento à espera da resposta da pessoa. As áreas
 * ficam montadas juntas: cada uma pergunta pelo seu texto antes de deixar fechar.
 */
export function useCloseGuard(dirty: boolean) {
    const [leaving, setLeaving] = useState<(() => void) | null>(null)
    const guardRef = useContext(CloseGuardContext)
    useLayoutEffect(() => {
        if (!guardRef || !dirty) return
        const before = guardRef.current
        let active = true
        const hold = (close: () => void) => {
            const next = () => (before ? before(close) : close())
            if (active) setLeaving(() => next)
            else next()
        }
        guardRef.current = hold
        return () => {
            active = false
            if (guardRef.current === hold) guardRef.current = before
        }
    }, [guardRef, dirty])
    return [leaving, setLeaving] as const
}
