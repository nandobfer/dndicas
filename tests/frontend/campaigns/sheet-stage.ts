import { act } from "@testing-library/react"
import { vi } from "vitest"

/** Medidas que o happy-dom não calcula. `CHROME` é o que a janela gasta com bordas e barra de rolagem. */
export const CHROME = 8
export const TOOLBAR = 100
export const layout = { screen: 1920, frame: 1200, sheet: 2000 }

/** `frame` é a largura de abertura, que o happy-dom não resolve. Maximizada ou restaurada, a janela tem largura própria em px, e é ela que vale. */
const frameWidth = (element: HTMLElement) => {
    const { width } = element.closest<HTMLElement>("[data-glass-window]")!.style
    return /^[\d.]+px$/.test(width) ? Number.parseFloat(width) : layout.frame
}

const observers = new Set<() => void>()
/** O navegador avisa a mudança de tamanho. */
export const resized = (next: Partial<typeof layout> = {}) =>
    act(() => {
        Object.assign(layout, next)
        observers.forEach((notify) => notify())
    })

const shown = (element: Element) => !element.closest("[hidden]")
const property = (name: "offsetWidth" | "clientWidth" | "offsetHeight", read: (element: HTMLElement) => number) =>
    vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) {
        return shown(this) ? read(this) : 0
    })

/** Simula a janela: a área de rolagem começa em (0, 0) e a ficha vem depois da barra de ações. */
export function installLayout() {
    Object.assign(layout, { screen: 1920, frame: 1200, sheet: 2000 })
    observers.clear()
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(private readonly callback: () => void) {}
            private readonly notify = () => this.callback()
            observe() {
                observers.add(this.notify)
            }
            unobserve() {}
            disconnect() {
                observers.delete(this.notify)
            }
        },
    )
    property("offsetWidth", (element) => (element.matches("[data-glass-window]") ? frameWidth(element) : element.matches("[data-window-scroll]") ? frameWidth(element) - CHROME : 0))
    property("clientWidth", (element) => (element.matches("[data-window-scroll]") ? frameWidth(element) - CHROME : element.matches("[data-window-group]") ? layout.screen : 0))
    property("offsetHeight", (element) => (element.matches("[data-sheet-stage]") ? layout.sheet : 0))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const scroller = this.closest("[data-window-scroll]")
        if (this.matches("[data-window-scroll]")) return new DOMRect(0, 0, frameWidth(this) - CHROME, 700)
        if (scroller && this.matches("[data-sheet-scale]")) return new DOMRect(-scroller.scrollLeft, TOOLBAR - scroller.scrollTop, 0, 0)
        return new DOMRect(0, 0, 0, 0)
    })
}
