import { useEffect, useSyncExternalStore, type RefObject } from "react"
import { flushSync } from "react-dom"

/** Quem se sobrepõe na mesa: as janelas da preparação, a do som e o Escudo do Mestre. */
export type WindowGroup = "preparation" | "sound" | "shield"
/** De trás para a frente. Um grupo sem janela visível fica atrás de todos, e assim não encobre ninguém. */
let order: WindowGroup[] = ["shield", "sound", "preparation"]
const visible: Record<WindowGroup, number> = { preparation: 0, sound: 0, shield: 0 }
/** Janela da preparação pedida de novo: fica acima das outras do grupo, que entre si seguem a ordem do DOM. */
let lifted: string | null = null
const lift = (id: string | null) => {
    if (lifted === id) return
    lifted = id
    notify()
}
type Covered = { group: WindowGroup; root: HTMLElement; title: string; show: () => void }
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
    const root = target instanceof Element && target.closest("[data-glass-window]")?.closest<HTMLElement>("[data-window-group]")
    if (!root) return
    const group = root.dataset.windowGroup as WindowGroup
    if (group === "preparation" && root.dataset.windowId !== lifted) lift(null)
    raiseWindows(group)
}
const anyVisible = () => Object.values(visible).some(Boolean)

/**
 * Uma janela apareceu à frente. Com `called`, ela já existia e foi pedida pelo nome: passa também à frente das do grupo dela, até outra
 * aparecer ou ser clicada. Quando a última do grupo sai, nada dele encobre as outras.
 */
export function showWindow(group: WindowGroup, called: string | null = null) {
    if (!anyVisible()) document.addEventListener("pointerdown", pick, true)
    visible[group]++
    if (group === "preparation") lift(called)
    raiseWindows(group)
    return () => {
        if (called && lifted === called) lift(null)
        if (!--visible[group]) place([group, ...order.filter((other) => other !== group)])
        if (!anyVisible()) document.removeEventListener("pointerdown", pick, true)
    }
}
export const coveredWindows = {
    /** Janela aberta, que outra pode encobrir. A minimizada volta pela barra de janelas. */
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
const LAYERS = ["z-[45]", "z-[46]", "z-[47]", "z-[48]"]
/** A de cima fica em 48: a 49 já é do menu do cabeçalho e da ficha do token. O nível a mais é da janela pedida de novo. */
export function useWindowLayer(group: WindowGroup = "preparation", id?: string) {
    const depth = useSyncExternalStore(
        subscribe,
        () => {
            const over = order.length - 1 - order.indexOf(group)
            const passed = lifted !== null && lifted !== id && order.indexOf("preparation") >= order.indexOf(group)
            return over + (passed ? 1 : 0)
        },
        () => 0,
    )
    const behind = useSyncExternalStore(
        subscribe,
        () => order.at(-1) !== group,
        () => false,
    )
    return { behind, layer: LAYERS[LAYERS.length - 1 - depth]! }
}
const none: Covered[] = []
/**
 * As janelas abertas atrás deste grupo, da mais ao fundo para a mais próxima. De cada grupo vem só a de cima, porque as dele vêm à
 * frente juntas. Quem não está à frente não oferece nenhuma.
 */
export function useCovered(own: WindowGroup) {
    const all = useSyncExternalStore(
        subscribe,
        () => covered,
        () => none,
    )
    const called = useSyncExternalStore(
        subscribe,
        () => lifted,
        () => null,
    )
    const stack = useSyncExternalStore(
        subscribe,
        () => order,
        () => order,
    )
    if (stack.at(-1) !== own) return none
    return stack.slice(0, -1).flatMap((group) => {
        const windows = all.filter((other) => other.group === group)
        return windows.find(({ root }) => root.dataset.windowId === called) ?? windows.at(-1) ?? []
    })
}
/** Traz a janela e leva o foco ao título dela: o botão acionado some, e o próximo Tab segue nos controles da janela. */
export function reveal(root: HTMLElement | null, change: () => void) {
    flushSync(change)
    const title = root?.querySelector<HTMLElement>("[data-window-title]")
    if (!title) return
    title.tabIndex = -1
    title.focus({ preventScroll: true })
}
/** Registra uma janela à vista, para a que ficar na frente oferecer a volta a ela. */
export function useCoverable(root: RefObject<HTMLElement | null>, title: string, visible: boolean, group: WindowGroup = "preparation") {
    useEffect(() => {
        const el = root.current
        if (!visible || !el) return
        return coveredWindows.offer({ group, root: el, title, show: () => reveal(el, () => raiseWindows(group)) })
    }, [root, title, visible, group])
}
