import { useCallback, useEffect } from "react"
import { onAppFocus } from "@/features/desktop/windows/bridge"
import { isTypingTarget } from "../tools/shortcuts"
import type { Transmission } from "../call/transmission"

/** Segurar para falar dentro da página: a tecla M e o botão. O atalho global chega pelo aplicativo e não depende do foco. */
export function usePushToTalk(active: boolean, tx: Pick<Transmission, "press" | "release">) {
    // Soltar antes: um controle desativado no meio da fala não avisa que foi solto.
    const press = useCallback(() => {
        tx.release("pointer")
        tx.press("pointer")
    }, [tx])
    const release = useCallback(() => tx.release("pointer"), [tx])
    useEffect(() => {
        if (!active) return
        const ac = new AbortController(),
            opts = { signal: ac.signal }
        const letGo = () => {
            tx.release("key")
            tx.release("pointer")
        }
        const editing = (target: EventTarget | null) =>
            isTypingTarget(target) ||
            (target instanceof Element &&
                target.closest(
                    "[role=combobox],[role=listbox],[role=menu],[role=slider],[role=option],[role=alertdialog],[contenteditable]",
                ))
        window.addEventListener(
            "keydown",
            (e) => {
                if (
                    e.code !== "KeyM" ||
                    e.repeat ||
                    e.isComposing ||
                    e.defaultPrevented ||
                    e.altKey ||
                    e.ctrlKey ||
                    e.metaKey ||
                    e.shiftKey ||
                    editing(e.target) ||
                    editing(document.activeElement)
                )
                    return
                tx.release("key")
                tx.press("key")
            },
            opts,
        )
        window.addEventListener(
            "keyup",
            (e) => {
                if (e.code === "KeyM") tx.release("key")
            },
            { ...opts, capture: true },
        )
        const stop = onAppFocus(letGo)
        document.addEventListener("visibilitychange", letGo, opts)
        document.addEventListener(
            "focusin",
            (e) => {
                if (editing(e.target)) letGo()
            },
            opts,
        )
        return () => {
            ac.abort()
            stop()
            letGo()
        }
    }, [active, tx])
    return { press, release }
}
