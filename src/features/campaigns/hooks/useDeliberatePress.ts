import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react"

/** Tempo, em ms, em que o botão recém-aberto ignora qualquer acionamento. */
export const SETTLE_MS = 500

/**
 * Só aciona o que foi pressionado de propósito neste botão, depois de ele estar na tela e com a mesma ação disponível do começo
 * ao fim. Um clique ou uma tecla que já estava em curso, e a repetição de uma tecla segurada, não contam. O clique sintético dos
 * leitores de tela (`detail` 0, sem tecla) continua valendo. `name` identifica a ação do momento; sem ele, o botão está travado.
 */
export function useDeliberatePress(name: string | undefined, action: () => void) {
    const opened = useRef(Infinity),
        pointer = useRef<boolean>(undefined),
        key = useRef<boolean>(undefined)
    useEffect(() => {
        opened.current = performance.now()
    }, [])
    // A ação mudou com o botão pressionado: a soltura não vale para a nova.
    useLayoutEffect(() => {
        for (const press of [pointer, key]) if (press.current) press.current = false
    }, [name])
    const ready = () => performance.now() - opened.current >= SETTLE_MS
    return {
        onPointerDown: () => {
            pointer.current = ready()
        },
        onKeyDown: (e: KeyboardEvent) => {
            if (e.key !== "Enter" && e.key !== " ") return
            // Repetição sem o início aqui: a tecla já vinha pressionada, e a soltura dela também não vale.
            if (e.repeat) key.current ??= false
            else key.current = ready()
            if (!key.current) e.preventDefault()
        },
        onKeyUp: (e: KeyboardEvent) => {
            // Enter aciona na descida. Espaço aciona na subida, logo depois deste evento.
            if (e.key === "Enter") key.current = undefined
            else if (e.key === " ") setTimeout(() => (key.current = undefined))
        },
        onClick: (e: MouseEvent) => {
            const press = e.detail ? pointer : key
            const deliberate = press.current ?? (!e.detail && ready())
            press.current = undefined
            if (deliberate) action()
        },
    }
}
