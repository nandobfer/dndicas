import { useEffect } from "react"

/** Abaixo disso é barra do navegador, e não teclado. */
const MIN_KEYBOARD = 120

/** Altura coberta pelo teclado virtual, sem confundir com a pinça de zoom da página. */
export function keyboardInset(windowHeight: number, viewport: Pick<VisualViewport, "height" | "offsetTop" | "scale">) {
    if (viewport.scale > 1.05) return 0
    const covered = Math.round(windowHeight - viewport.height - viewport.offsetTop)
    return covered >= MIN_KEYBOARD ? covered : 0
}

/**
 * Publica a altura do teclado em `--keyboard`, na raiz do documento, para o editor de texto e as janelas subirem.
 * O mapa não usa a variável: ele não muda de tamanho, então abrir o teclado não mexe na câmera nem interrompe gestos.
 */
export function useKeyboardInset() {
    useEffect(() => {
        const viewport = window.visualViewport
        if (!viewport) return
        const root = document.documentElement
        let last = 0
        const measure = () => {
            const next = keyboardInset(window.innerHeight, viewport)
            if (next === last) return
            const opened = !last && next > 0
            last = next
            root.style.setProperty("--keyboard", `${next}px`)
            root.toggleAttribute("data-table-keyboard", next > 0)
            if (!opened) return
            // O painel encolhe depois do foco: o campo precisa continuar à vista dentro dele.
            const field = document.activeElement
            requestAnimationFrame(() => {
                if (field instanceof HTMLElement && field.closest("[data-glass-window], [role=dialog]"))
                    field.scrollIntoView?.({ block: "nearest" })
            })
        }
        const abort = new AbortController(),
            { signal } = abort
        viewport.addEventListener("resize", measure, { signal })
        viewport.addEventListener("scroll", measure, { signal })
        measure()
        return () => {
            abort.abort()
            root.style.removeProperty("--keyboard")
            root.removeAttribute("data-table-keyboard")
        }
    }, [])
}
