import { useEffect } from "react"

/** O destaque do trecho que o mestre pediu para abrir. Vai junto de `data-mark` em cada lugar que pode ser destacado. */
export const MARKED = "scroll-mt-28 outline-none data-[marked]:ring-2 data-[marked]:ring-primary"
const WAIT_MS = 15_000

/** Leva ao elemento com `data-mark` igual a `mark` e o destaca, esperando a tela dele carregar (DND-143). Numa aba oculta ele ainda não conta. */
export function useMarkedPlace(mark: string | null) {
    useEffect(() => {
        if (!mark) return
        let found: HTMLElement | null = null
        const look = () => {
            if (found?.isConnected) return
            found = [...document.querySelectorAll<HTMLElement>("[data-mark]")].find((element) => element.dataset.mark === mark && !element.closest("[hidden]")) ?? null
            if (!found) return
            found.dataset.marked = ""
            found.tabIndex = -1
            found.focus({ preventScroll: true })
            found.scrollIntoView({ block: "center" })
        }
        const observer = new MutationObserver(look)
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-mark"] })
        // Depois disso, o que se queria ver não está mais lá.
        const timer = setTimeout(() => observer.disconnect(), WAIT_MS)
        look()
        return () => {
            observer.disconnect()
            clearTimeout(timer)
            if (found) delete found.dataset.marked
        }
    }, [mark])
}
