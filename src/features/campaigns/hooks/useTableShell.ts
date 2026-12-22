import { useEffect, useLayoutEffect } from "react"
import { closeDock, isWindow, markTable, showDock, useDock } from "../table/dock"
import { useQuality } from "../table/quality"
import { useKeyboardInset } from "./useKeyboardInset"
import { useTableLayout } from "./useTableLayout"

/**
 * Formato da mesa em atributos do `<html>`, lidos por `globals.css`. Ficam na raiz porque as janelas saem em portal.
 * Só classes mudam: girar o aparelho não desmonta a mesa, então seleção, rascunhos e conexão continuam.
 */
export function useTableShell() {
    const layout = useTableLayout(),
        { panel } = useDock(),
        { effects } = useQuality()
    const { compact, side, large } = layout,
        lite = !effects.blur
    useKeyboardInset()
    useLayoutEffect(() => {
        const root = document.documentElement
        const values = {
            "data-table-compact": compact && (side ? "side" : "bottom"),
            "data-table-large": large && "",
            "data-table-lite": lite && "",
            // Fichas e Combate são janelas: não escondem as demais.
            "data-table-panel": compact && panel && !isWindow(panel) && panel,
        }
        for (const [name, value] of Object.entries(values))
            if (typeof value === "string") root.setAttribute(name, value)
            else root.removeAttribute(name)
        return () => Object.keys(values).forEach((name) => root.removeAttribute(name))
    }, [compact, side, large, lite, panel])
    // Painéis do dock não existem na tela grande. As janelas continuam abertas.
    useEffect(() => {
        if (!compact) closeDock("tools", "options", "dice", "call", "more", "people")
    }, [compact])
    useLayoutEffect(() => {
        markTable(true)
        const abort = new AbortController(),
            { signal } = abort
        // Tocar no mapa recolhe o que o cobre. Os dados ficam: a rolagem é composta olhando a mesa.
        const outside = ({ target }: Event) => {
            if (target instanceof HTMLCanvasElement && target.closest("[data-campaign-table]"))
                closeDock("tools", "options", "call", "more", "people")
        }
        const escape = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !e.defaultPrevented) closeDock("tools", "options", "dice", "call", "more", "people")
        }
        document.addEventListener("pointerdown", outside, { signal, capture: true })
        document.addEventListener("keydown", escape, { signal })
        return () => {
            abort.abort()
            markTable(false)
            showDock()
        }
    }, [])
    return layout
}

/** Janelas abertas a partir da mesa em tela pequena, que ocupam a área acima do dock. No lobby seguem como sempre. */
export function useCompactWindows() {
    const { compact } = useTableLayout(),
        { table } = useDock()
    return compact && table
}
