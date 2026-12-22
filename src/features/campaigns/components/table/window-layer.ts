import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react"
import { flushSync } from "react-dom"

let front = false,
    others = 0
type Covered = { root: HTMLElement; title: string; visible: boolean; show: () => void }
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
        // Na mesma camada, quem vem depois no DOM fica por cima, em qualquer ordem de registro.
        covered = [...covered, entry].sort((a, b) =>
            a.root.compareDocumentPosition(b.root) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
        )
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
/** A janela a que o som oferece a volta: a de cima, porque as da preparação vêm à frente juntas. */
export function useCovered() {
    const all = useSyncExternalStore(
        subscribe,
        () => covered,
        () => none,
    )
    return all.filter(({ visible }) => visible).at(-1) ?? all.at(-1)
}
/** Traz a janela e leva o foco ao título dela: o botão acionado some, e o próximo Tab segue nos controles da janela. */
export function reveal(root: HTMLElement | null, change: () => void) {
    flushSync(change)
    const title = root?.querySelector<HTMLElement>("[data-window-title]")
    if (!title) return
    title.tabIndex = -1
    title.focus({ preventScroll: true })
}
/** Registra uma janela da preparação para o som oferecer a volta a ela. */
export function useCoverable(root: RefObject<HTMLElement | null>, title: string, present: boolean, mini: boolean, restore: () => void) {
    const latest = useRef(restore)
    useEffect(() => {
        latest.current = restore
    })
    useEffect(() => {
        const el = root.current
        if (!present || !el) return
        return soundFront.offer({
            root: el,
            title,
            visible: !mini,
            show: () =>
                reveal(el, () => {
                    latest.current()
                    soundFront.set(false)
                }),
        })
    }, [root, title, present, mini])
}
