import { useCallback, useEffect, useRef } from "react"
import { isTypingTarget } from "../tools/shortcuts"

export function usePushToTalk(active: boolean, transmit: (on: boolean) => void) {
    const held = useRef(false)
    const release = useCallback(() => {
        if (held.current) {
            held.current = false
            transmit(false)
        }
    }, [transmit])
    const press = useCallback(() => {
        if (active && !held.current) {
            held.current = true
            transmit(true)
        }
    }, [active, transmit])
    useEffect(() => {
        if (!active) return
        const ac = new AbortController(),
            opts = { signal: ac.signal }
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
                press()
            },
            opts,
        )
        window.addEventListener(
            "keyup",
            (e) => {
                if (e.code === "KeyM") release()
            },
            { ...opts, capture: true },
        )
        window.addEventListener("blur", release, opts)
        document.addEventListener("visibilitychange", release, opts)
        document.addEventListener(
            "focusin",
            (e) => {
                if (editing(e.target)) release()
            },
            opts,
        )
        return () => {
            ac.abort()
            release()
        }
    }, [active, press, release])
    return { press, release }
}
