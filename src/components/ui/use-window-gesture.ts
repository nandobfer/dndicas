"use client"

import * as React from "react"
import { clampWindowPosition, resizeWindow, type WindowArea, type WindowEdge, type WindowRect, type WindowSize } from "./glass-window-bounds"

/** Abaixo disso é clique, e a janela não sai do lugar. */
const DRAG_THRESHOLD = 3

export const EDGE_CURSOR: Record<WindowEdge, string> = {
    n: "ns-resize",
    s: "ns-resize",
    e: "ew-resize",
    w: "ew-resize",
    ne: "nesw-resize",
    sw: "nesw-resize",
    nw: "nwse-resize",
    se: "nwse-resize",
}

// 6 px para fora da janela. Para dentro, 2 px nas bordas e 8 px nos cantos de cima, para não cobrir os botões; os de baixo
// vão até a marca visual. Os cantos vêm depois e ficam por cima das bordas. No toque, os tamanhos estão no `globals.css`.
export const RESIZE_HANDLES: Array<[WindowEdge, string]> = [
    ["n", "-top-1.5 inset-x-0 h-2"],
    ["s", "-bottom-1.5 inset-x-0 h-2"],
    ["e", "-right-1.5 inset-y-0 w-2"],
    ["w", "-left-1.5 inset-y-0 w-2"],
    ["nw", "-top-1.5 -left-1.5 size-3.5"],
    ["ne", "-top-1.5 -right-1.5 size-3.5"],
    ["sw", "-bottom-1.5 -left-1.5 size-6.5"],
    ["se", "-bottom-1.5 -right-1.5 size-6.5"],
]

interface WindowGestureOptions {
    enabled: boolean
    min: WindowSize
    /** Para a transição em andamento e devolve onde a janela está e a área que ela pode ocupar. */
    begin: (edge: WindowEdge | null) => { rect: WindowRect, area: WindowArea }
    update: (rect: WindowRect, edge: WindowEdge | null) => void
    /** Chamado uma vez por gesto. `rect` é nulo quando não houve movimento. */
    finish: (rect: WindowRect | null, edge: WindowEdge | null) => void
}

/**
 * Gesto de ponteiro das janelas glass: move (`edge` nulo) ou redimensiona pela borda pedida. Os limites são medidos no
 * início de cada gesto, então nenhum gesto herda os do anterior.
 */
export function useWindowGesture(options: WindowGestureOptions) {
    const latest = React.useRef(options)
    const stop = React.useRef<(() => void) | null>(null)
    React.useLayoutEffect(() => {
        latest.current = options
    })

    // Antes dos efeitos da janela, que não mexem nela enquanto houver gesto.
    React.useLayoutEffect(() => {
        if (!options.enabled) stop.current?.()
    }, [options.enabled])
    React.useEffect(() => () => stop.current?.(), [])

    const start = React.useCallback((event: React.PointerEvent<HTMLElement>, edge: WindowEdge | null) => {
        if (stop.current || !latest.current.enabled || event.button !== 0 || !event.isPrimary) return
        if (event.target instanceof Element && event.target.closest("[data-window-action]")) return
        event.preventDefault()

        const { pointerId, clientX, clientY } = event
        const abort = new AbortController()
        const listen = { signal: abort.signal, capture: true }
        const { style } = document.body
        const previous = { cursor: style.cursor, userSelect: style.userSelect }
        let origin: ReturnType<WindowGestureOptions["begin"]> | null = null
        let rect: WindowRect | null = null

        // pointerup, pointercancel e lostpointercapture podem chegar no mesmo gesto: só o primeiro encerra.
        const end = () => {
            if (stop.current !== end) return
            stop.current = null
            abort.abort()
            Object.assign(style, previous)
            latest.current.finish(rect, edge)
        }
        stop.current = end
        const move = (moved: PointerEvent) => {
            if (moved.pointerId !== pointerId) return
            const dx = moved.clientX - clientX
            const dy = moved.clientY - clientY
            if (!origin) {
                if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
                origin = latest.current.begin(edge)
                style.cursor = edge ? EDGE_CURSOR[edge] : "grabbing"
                style.userSelect = "none"
            }
            const { rect: from, area } = origin
            rect = edge
                ? resizeWindow({ rect: from, edge, dx, dy, min: latest.current.min, area })
                : { ...from, ...clampWindowPosition({ x: from.x + dx, y: from.y + dy }, from, area) }
            latest.current.update(rect, edge)
        }
        const release = (released: PointerEvent) => {
            if (released.pointerId === pointerId) end()
        }
        document.addEventListener("pointermove", move, listen)
        document.addEventListener("pointerup", release, listen)
        document.addEventListener("pointercancel", release, listen)
        document.addEventListener("lostpointercapture", release, listen)
        try {
            event.currentTarget.setPointerCapture(pointerId)
        } catch {
            // O ponteiro já foi solto: os ouvintes do documento encerram o gesto.
        }
    }, [])

    return { start, isActive: React.useCallback(() => stop.current !== null, []) }
}
