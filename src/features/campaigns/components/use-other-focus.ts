import { useCallback, useEffect, useRef, useState } from "react"

/** Leva o foco ao campo que "Outra" abre. Só ao confirmar a opção: passar por ela com as setas não tira o foco do seletor. */
export function useOtherFocus() {
    const field = useRef<HTMLInputElement>(null)
    const [asked, setAsked] = useState(0)
    // Num efeito: ao confirmar, o campo ainda não está na tela.
    useEffect(() => {
        if (!asked) return
        field.current?.focus()
        field.current?.select()
    }, [asked])
    return { field, focusField: useCallback(() => setAsked((count) => count + 1), []) }
}
