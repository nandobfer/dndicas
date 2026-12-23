import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react"
import { flushSync } from "react-dom"

/** Quem se sobrepõe na mesa: as janelas da preparação, a do som e o Escudo do Mestre. */
export type WindowGroup = "preparation" | "sound" | "shield"
/** De trás para a frente. Um grupo sem janela visível fica atrás de todos, e assim não encobre ninguém. */
let order: WindowGroup[] = ["shield", "sound", "preparation"]
const visible: Record<WindowGroup, number> = { preparation: 0, sound: 0, shield: 0 }
type Covered = { root: HTMLElement; title: string; visible: boolean; show: () => void }
let covered: Covered[] = []
const listeners = new Set<() => void>()
const notify = () => {
    for (const listener of listeners) listener()
}
const place = (next: WindowGroup[]) => {
    if (next.join() === order.join()) return
    order = next
    notify()
}
/** Traz um grupo inteiro à frente: a ordem entre as janelas dele não muda. */
export const raiseWindows = (group: WindowGroup) => place([...order.filter((other) => other !== group), group])

// Clicar numa janela encoberta também a traz de volta.
const pick = ({ target }: PointerEvent) => {
    const group = target instanceof Element && target.closest("[data-glass-window]")?.closest<HTMLElement>("[data-window-group]")?.dataset.windowGroup
    if (group) raiseWindows(group as WindowGroup)
}
const anyVisible = () => Object.values(visible).some(Boolean)

/** Uma janela apareceu à frente. Quando a última do grupo sai, nada dele encobre as outras. */
export function showWindow(group: WindowGroup) {
    if (!anyVisible()) document.addEventListener("pointerdown", pick, true)
    visible[group]++
    raiseWindows(group)
    return () => {
        if (!--visible[group]) place([group, ...order.filter((other) => other !== group)])
        if (!anyVisible()) document.removeEventListener("pointerdown", pick, true)
    }
}
export const coveredWindows = {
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
const LAYERS = ["z-[46]", "z-[47]", "z-[48]"]
/** A de cima fica em 48: a 49 já é do menu do cabeçalho e da ficha do token. */
export function useWindowLayer(group: WindowGroup = "preparation") {
    const at = useSyncExternalStore(
        subscribe,
        () => order.indexOf(group),
        () => LAYERS.length - 1,
    )
    return { behind: at < LAYERS.length - 1, layer: LAYERS[at]! }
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
        return coveredWindows.offer({
            root: el,
            title,
            visible: !mini,
            show: () =>
                reveal(el, () => {
                    latest.current()
                    raiseWindows("preparation")
                }),
        })
    }, [root, title, present, mini])
}
