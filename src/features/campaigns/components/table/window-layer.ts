import { useSyncExternalStore } from "react"

let front = false,
    others = 0
type Covered = { title: string; visible: boolean; show: () => void }
let covered: Covered[] = []
const listeners = new Set<() => void>()
const notify = () => {
    for (const listener of listeners) listener()
}
/** Quem está à frente quando se sobrepõem: a janela do som ou as da preparação. */
export const soundFront = {
    set(next: boolean) {
        if (front === next) return
        front = next
        notify()
    },
    /** Uma janela da preparação apareceu à frente. Sem nenhuma aberta, nada encobre o som. */
    cover() {
        others++
        soundFront.set(false)
        return () => {
            if (!--others) soundFront.set(true)
        }
    },
    /** Janela da preparação, aberta ou minimizada, que o som pode encobrir junto com o próprio botão dela. */
    offer(entry: Covered) {
        covered = [...covered, entry]
        notify()
        return () => {
            covered = covered.filter((other) => other !== entry)
            notify()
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
const none: Covered[] = []
/** A janela a que o som oferece a volta. Basta uma: as da preparação vêm à frente juntas. */
export function useCovered() {
    const all = useSyncExternalStore(
        subscribe,
        () => covered,
        () => none,
    )
    return all.filter(({ visible }) => visible).at(-1) ?? all.at(-1)
}
