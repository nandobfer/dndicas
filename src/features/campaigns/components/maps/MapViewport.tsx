import { useState, useRef, useEffect, useLayoutEffect, type RefObject } from "react"
import { Button } from "@/components/ui/opex/button"
import type { Grid } from "../../maps/schema"
import type { Preview } from "../../scenes/schema"
import type { Camera } from "../../maps/geometry"
import type { Tool } from "../../maps/renderer"
import { attachMap } from "../../maps/interaction"
export type Control = ReturnType<typeof attachMap>
export function MapViewport({
    map,
    tool,
    grid,
    change,
    control,
    camera,
    zoom,
    coords,
    onControl,
    ready,
    autoFocus = false,
    dice,
    veiled = false,
    cover = false,
}: {
    map: Preview
    tool: Tool
    grid: Grid
    change: (g: Grid) => void
    control: RefObject<Control | null>
    camera: RefObject<Camera | null>
    zoom: RefObject<HTMLButtonElement | null>
    coords: RefObject<HTMLSpanElement | null>
    onControl?: (control: Control | null) => void
    autoFocus?: boolean
    dice?: React.ReactNode
    /** O mapa só aparece sob a máscara de luz recebida da sala. */
    veiled?: boolean
    /** Abre preenchendo a área; sem borda nem canto arredondado, porque o mapa vai até as bordas da tela. */
    cover?: boolean
    ready: (loaded: boolean) => void
}) {
    const canvas = useRef<HTMLCanvasElement>(null),
        back = useRef<HTMLCanvasElement>(null),
        [retry, again] = useState(0),
        [state, update] = useState("loading")
    const inputs = useRef({ grid, tool })
    const notify = useRef(onControl)
    useLayoutEffect(() => {
        notify.current = onControl
    }, [onControl])
    useEffect(() => {
        inputs.current = { grid, tool }
        control.current?.update(grid, tool)
    }, [grid, tool, control])
    const { width, height, image } = map
    useEffect(() => {
        if (state !== "failed") return
        const reconnect = () => again((n) => n + 1)
        window.addEventListener("online", reconnect)
        return () => window.removeEventListener("online", reconnect)
    }, [state])
    useEffect(() => {
        const el = canvas.current!,
            img = new Image()
        let active = true
        img.src = image
        void img
            .decode()
            .then(() => {
                if (!active) return
                control.current = attachMap(
                    el,
                    { width, height },
                    img,
                    inputs.current.grid,
                    inputs.current.tool,
                    camera,
                    change,
                    (p, z) => {
                        if (zoom.current) zoom.current.textContent = `${+(100 * z).toFixed(1)}%`
                        if (coords.current) coords.current.textContent = `X: ${p.x.toFixed(1)}   Y: ${p.y.toFixed(1)}`
                    },
                    (available) => {
                        update(available ? "ready" : "failed")
                        ready(available)
                    },
                    { back: back.current, veiled, cover },
                )
                notify.current?.(control.current)
                ready(true)
                update("ready")
                if (autoFocus) el.focus({ preventScroll: true })
            })
            .catch(() => {
                if (active) {
                    update("failed")
                    ready(false)
                }
            })
        return () => {
            active = false
            if (control.current) notify.current?.(null)
            control.current?.destroy()
            control.current = null
            img.removeAttribute("src")
        }
    }, [autoFocus, camera, change, control, coords, zoom, width, height, image, retry, ready, veiled, cover])
    return (
        <div className={`relative min-w-0 flex-1 overflow-hidden bg-slate-950 ${cover ? "" : "rounded-xl"}`}>
            <canvas key={`map-${retry}`} ref={back} aria-hidden data-map-ground className="pointer-events-none absolute inset-0 size-full" />
            <canvas
                key={retry}
                ref={canvas}
                aria-label="Mapa"
                aria-busy={state !== "ready"}
                tabIndex={0}
                className={`absolute inset-0 size-full touch-none outline-none ${tool === "move" ? "cursor-grab active:cursor-grabbing" : tool === "select" ? "cursor-default" : "cursor-crosshair"}`}
            />
            <div data-map-overlay="dice" className="pointer-events-none absolute inset-0">{dice}</div>
            {state !== "ready" ? (
                <div className="absolute inset-0 grid place-items-center">
                    {state === "failed" ? (
                        <Button
                            onClick={() => {
                                update("loading")
                                again(retry + 1)
                            }}
                        >
                            Falha ao abrir. Tentar novamente
                        </Button>
                    ) : (
                        "Carregando mapa…"
                    )}
                </div>
            ) : tool === "align" || tool === "snap" ? (
                <div className="pointer-events-none absolute inset-x-2 bottom-1 mx-auto w-fit rounded-lg bg-black/70 px-3 py-1 text-center text-xs text-white/90">
                    {tool === "align"
                        ? "Laranja: origem · Azul: 4 células · Verde: ajuste distante · Roxo: girar · Ctrl/⌘: precisão"
                        : "Segure Shift para mover livremente"}
                </div>
            ) : null}
        </div>
    )
}
