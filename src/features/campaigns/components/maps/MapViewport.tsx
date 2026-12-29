import { useState, useRef, useCallback, useEffect, useLayoutEffect, type RefObject } from "react"
import { Button } from "@/components/ui/opex/button"
import type { PublishedMap } from "@/features/desktop/map-cache"
import type { Grid } from "../../maps/schema"
import type { Preview } from "../../scenes/schema"
import type { Camera } from "../../maps/geometry"
import type { Tool } from "../../maps/renderer"
import { attachMap } from "../../maps/interaction"
import type { Handle } from "../../engine/resources"
import type { MapSource } from "../../maps/map-source"
import { isWhole, type MapState, type OpenedMap } from "../../maps/progressive-loader"
import { useMapEngine, useMeasureEngine } from "../../hooks/useTableEngine"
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
    whole,
    refresh,
    autoFocus = false,
    dice,
    veiled = false,
    cover = false,
    retain,
    published,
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
    /** Identidade da cena na mesa: ao voltar logo a ela, as regiões prontas são aproveitadas. */
    retain?: string
    /** O que a mesa publicou, para o cache do aplicativo. Passe um objeto estável. */
    published?: PublishedMap
    /** Há uma imagem utilizável, ainda que só a miniatura. */
    ready?: (loaded: boolean) => void
    /** O original foi lido inteiro. Use para confirmar algo sobre a imagem: a miniatura não basta. */
    whole?: (loaded: boolean) => void
    /** Confere, antes de uma nova tentativa, se a imagem ainda é a atual. Com `false`, quem chama já vai abrir a nova e esta não é lida de novo. */
    refresh?: () => Promise<boolean>
}) {
    const canvas = useRef<HTMLCanvasElement>(null),
        back = useRef<HTMLCanvasElement>(null),
        [retry, again] = useState(0),
        [state, update] = useState<MapState>("loading"),
        [checking, check] = useState(false),
        maps = useMapEngine(),
        // Só a mesa publicada aproveita o quadro anterior. A Preparação e as prévias desenham tudo.
        table = useMeasureEngine(),
        compose = cover ? table?.compose : undefined
    const inputs = useRef({ grid, tool })
    const notify = useRef(onControl),
        complete = useRef(whole)
    useLayoutEffect(() => {
        notify.current = onControl
        complete.current = whole
    }, [onControl, whole])
    useEffect(() => {
        inputs.current = { grid, tool }
        control.current?.update(grid, tool)
    }, [grid, tool, control])
    const { width, height, image, thumbnail } = map,
        video = !!map.video
    const opened = useRef<OpenedMap>(undefined)
    const reopen = useCallback(async () => {
        if (checking) return
        const current = opened.current
        if (refresh) {
            check(true)
            const same = await refresh().finally(() => check(false))
            if (!same || opened.current !== current) return
        }
        if (state === "degraded") return current?.retry()
        update("loading")
        again((n) => n + 1)
    }, [checking, refresh, state])
    useEffect(() => {
        if (state !== "failed" && state !== "degraded") return
        const reconnect = () => void reopen()
        window.addEventListener("online", reconnect)
        return () => window.removeEventListener("online", reconnect)
    }, [state, reopen])
    useEffect(() => {
        const el = canvas.current!
        let latest: MapState = "loading",
            /** O desenho funciona. É separado da leitura do arquivo, que continua andando com o Canvas perdido ou uma camada em erro. */
            drawing = true,
            surface: Handle | undefined
        const show = () => {
            complete.current?.(drawing && isWhole(latest))
            update(drawing ? latest : "failed")
        }
        const visible = () => el.clientWidth > 0 && el.clientHeight > 0
        function attach(source: MapSource) {
            const next = attachMap(
                el,
                { width, height },
                source,
                inputs.current.grid,
                inputs.current.tool,
                camera,
                change,
                (p, z) => {
                    if (zoom.current) zoom.current.textContent = `${+(100 * z).toFixed(1)}%`
                    if (coords.current) coords.current.textContent = `X: ${p.x.toFixed(1)}   Y: ${p.y.toFixed(1)}`
                },
                (available, reason) => {
                    // Erro em uma camada não é falta de memória.
                    if (!available && reason !== "draw") maps.resources.strain("context")
                    drawing = available
                    ready?.(available && latest !== "failed")
                    show()
                },
                { back: back.current, veiled, cover, track: current.track, compose },
            )
            surface = current.track("canvas", 0)
            next.onDraw(() => {
                const { current: ground } = back
                surface?.resize(4 * (el.width * el.height + (ground ? ground.width * ground.height : 0)))
                maps.resources.sample()
            })
            control.current = next
            notify.current?.(next)
            ready?.(true)
            if (autoFocus) el.focus({ preventScroll: true })
        }
        function report(next: MapState, source: MapSource) {
            if (next === "cancelled") return
            latest = next
            if (next === "failed") ready?.(false)
            else if (next !== "loading" && !control.current) {
                try {
                    attach(source)
                } catch {
                    latest = "failed"
                    ready?.(false)
                }
            }
            show()
        }
        const current = maps.open(
            { width, height, image, thumbnail, video, retain, published },
            cover ? "table" : "preparation",
            report,
            (change) => control.current?.invalidate(change),
            () => !document.hidden && visible(),
            () => {
                // Sem controle, o mapa ainda não apareceu: não há Canvas a esvaziar, só a leitura a cancelar.
                if (control.current ? !control.current.rest() : visible()) return false
                surface?.resize(0)
                return true
            },
        )
        opened.current = current
        // O desenho também retoma a leitura, mas não existe antes do primeiro controle nem passa por ela quando o vídeo está na tela.
        const observer = new ResizeObserver(() => visible() && current.wake())
        observer.observe(el)
        return () => {
            observer.disconnect()
            if (control.current) notify.current?.(null)
            control.current?.destroy()
            control.current = null
            current.destroy()
            opened.current = undefined
        }
    }, [autoFocus, camera, change, control, coords, zoom, width, height, image, thumbnail, video, maps, retry, ready, veiled, cover, retain, published, compose])
    const waiting = state === "loading" || state === "failed"
    return (
        <div className={`relative min-w-0 flex-1 overflow-hidden bg-slate-950 ${cover ? "" : "rounded-xl"}`}>
            <canvas key={`map-${retry}`} ref={back} aria-hidden data-map-ground className="pointer-events-none absolute inset-0 size-full" />
            <canvas
                key={retry}
                ref={canvas}
                aria-label="Mapa"
                aria-busy={waiting}
                tabIndex={0}
                className={`absolute inset-0 size-full touch-none outline-none ${tool === "move" ? "cursor-grab active:cursor-grabbing" : tool === "select" ? "cursor-default" : "cursor-crosshair"}`}
            />
            <div data-map-overlay="dice" className="pointer-events-none absolute inset-0">{dice}</div>
            {waiting ? (
                <div className="absolute inset-0 grid place-items-center">
                    {state === "failed" ? (
                        <div role="alert" className="grid justify-items-center gap-2 text-center">
                            <p>Não foi possível abrir o mapa.</p>
                            <Button disabled={checking} onClick={() => void reopen()}>
                                Tentar novamente
                            </Button>
                        </div>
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
            {!waiting && state !== "ready" && (
                <div
                    role="status"
                    className={`pointer-events-none absolute inset-x-2 mx-auto flex w-fit max-w-full items-center gap-2 rounded-lg bg-black/70 px-3 py-1 text-xs text-white/90 ${cover ? "top-[calc(var(--table-top,0px)_+_0.5rem)]" : "top-2"} ${state === "degraded" ? "" : "animate-in fade-in-0 fill-mode-backwards delay-500 motion-reduce:animate-none"}`}
                >
                    {state === "degraded" ? (
                        <>
                            O mapa está em qualidade reduzida.
                            <Button size="sm" variant="ghost" className="pointer-events-auto" disabled={checking} onClick={() => void reopen()}>
                                Tentar novamente
                            </Button>
                        </>
                    ) : (
                        "Refinando mapa…"
                    )}
                </div>
            )}
        </div>
    )
}
