import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react"

/** Tempo, em ms, em que o botão recém-aberto ignora qualquer acionamento. */
export const SETTLE_MS = 500

/**
 * Só aciona o que foi pressionado de propósito neste botão, depois de ele estar na tela. Um clique ou uma tecla que já estava
 * em curso, e a repetição de uma tecla segurada, não contam. O clique sintético dos leitores de tela (`detail` 0) continua valendo.
 */
export function useDeliberatePress(action: () => void) {
    const opened = useRef(Infinity),
        press = useRef<boolean>(undefined)
    useEffect(() => {
        opened.current = performance.now()
    }, [])
    const settled = () => performance.now() - opened.current >= SETTLE_MS
    return {
        onPointerDown: () => {
            press.current = settled()
        },
        onKeyDown: (e: KeyboardEvent) => {
            if (e.key !== "Enter" && e.key !== " ") return
            // Repetição sem o início aqui: a tecla já vinha pressionada, e a soltura dela também não vale.
            if (e.repeat) press.current ??= false
            else press.current = settled()
            if (!press.current) e.preventDefault()
        },
        onKeyUp: (e: KeyboardEvent) => {
            // Enter aciona na descida. Espaço aciona na subida, depois deste evento.
            if (e.key === "Enter") press.current = undefined
        },
        onClick: (e: MouseEvent) => {
            const deliberate = press.current ?? (e.detail === 0 && settled())
            press.current = undefined
            if (deliberate) action()
        },
    }
}
