import { useSyncExternalStore } from "react"

let front = false,
    others = 0
const listeners = new Set<() => void>()
/** Quem está à frente quando se sobrepõem: a janela do som ou as da preparação. */
export const soundFront = {
    set(next: boolean) {
        if (front === next) return
        front = next
        for (const listener of listeners) listener()
    },
    /** Uma janela da preparação apareceu à frente. Sem nenhuma aberta, nada encobre o som. */
    cover() {
        others++
        soundFront.set(false)
        return () => {
            if (!--others) soundFront.set(true)
        }
    },
}
const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}
/**
 * As janelas da preparação trocam de camada juntas, o que mantém a ordem entre elas. A de cima fica em 48: a 49 já é
 * do menu do cabeçalho e da ficha do token.
 */
export function useWindowLayer(sound = false) {
    const raised = useSyncExternalStore(
        subscribe,
        () => front,
        () => false,
    )
    const behind = raised !== sound
    return { behind, layer: behind ? "z-[47]" : "z-[48]" }
}
