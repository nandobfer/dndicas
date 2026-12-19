import { useState, useRef, useEffect, useCallback, type RefObject } from "react"
import { createPortal } from "react-dom"
import { Hand, MousePointer2, Scan, Grid2X2, Magnet, SlidersHorizontal, Undo2, Redo2 } from "lucide-react"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { randomId } from "@/lib/random-id"
import type { SaveMap } from "../../hooks/useCampaignMaps"
import { gridSchema, type Grid, type MapItem } from "../../maps/schema"
import type { Camera } from "../../maps/geometry"
import type { Tool } from "../../maps/renderer"
import { attachMap } from "../../maps/interaction"
import { GridSettings } from "./GridSettings"

type Control = ReturnType<typeof attachMap>
const tools = [
    ["select", "Selecionar", MousePointer2],
    ["move", "Mover", Hand],
    ["align", "Alinhar grade", Grid2X2],
    ["snap", "Testar encaixe", Magnet],
] as const
function MapViewport({
    map,
    tool,
    grid,
    change,
    control,
    camera,
    zoom,
    coords,
}: {
    map: MapItem
    tool: Tool
    grid: Grid
    change: (g: Grid) => void
    control: RefObject<Control | null>
    camera: RefObject<Camera | null>
    zoom: RefObject<HTMLButtonElement | null>
    coords: RefObject<HTMLSpanElement | null>
}) {
    const canvas = useRef<HTMLCanvasElement>(null),
        [retry, again] = useState(0),
        [state, update] = useState("loading")
    const inputs = useRef({ grid, tool })
    useEffect(() => {
        inputs.current = { grid, tool }
        control.current?.update(grid, tool)
    }, [grid, tool, control])
    const { width, height, image } = map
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
                    (ready) => update(ready ? "ready" : "failed"),
                )
                update("ready")
                el.focus({ preventScroll: true })
            })
            .catch(() => {
                if (active) update("failed")
            })
        return () => {
            active = false
            control.current?.destroy()
            control.current = null
            img.removeAttribute("src")
        }
    }, [camera, change, control, coords, zoom, width, height, image, retry])
    return (
        <div className="relative min-w-0 flex-1 overflow-hidden rounded-xl bg-slate-950">
            <canvas
                key={retry}
                ref={canvas}
                aria-label="Mapa"
                tabIndex={0}
                className={`absolute inset-0 size-full touch-none outline-none ${tool === "move" ? "cursor-grab active:cursor-grabbing" : tool === "select" ? "cursor-default" : "cursor-crosshair"}`}
            />
            <div data-map-overlay="dice" className="pointer-events-none absolute inset-0" />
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
            ) : (
                <div className="pointer-events-none absolute inset-x-2 bottom-1 mx-auto w-fit rounded-lg bg-black/70 px-3 py-1 text-center text-xs text-white/90">
                    {tool === "align"
                        ? "Laranja: origem · Azul: 4 células · Verde: ajuste distante · Roxo: girar · Ctrl/⌘: precisão"
                        : tool === "snap"
                          ? "Segure Shift para mover livremente"
                          : "Roda: zoom · Espaço + arrastar: mover"}
                </div>
            )}
        </div>
    )
}
export default function MapEditorWindow({
    map,
    save,
    close,
    paused,
    busy,
    view,
}: {
    map: MapItem
    save: SaveMap
    close: () => void
    paused: boolean
    busy: boolean
    view: boolean
}) {
    const [base, saved] = useState(map),
        [name, rename] = useState(map.name),
        [mini, minimize] = useState(false),
        [panel, toggle] = useState(() => window.innerWidth >= 800),
        [confirm, ask] = useState(false),
        [error, fail] = useState(""),
        [tool, select] = useState<Tool>("move")
    const [history, set] = useState({ items: [map.grid], index: 0 }),
        grid = history.items[history.index]
    const [position] = useState(() => ({ x: window.innerWidth * 0.05, y: 0 }))
    const camera = useRef<Camera | null>(null),
        control = useRef<Control | null>(null),
        zoom = useRef<HTMLButtonElement>(null),
        coords = useRef<HTMLSpanElement>(null),
        op = useRef("")
    const dirty = name !== base.name || JSON.stringify(grid) !== JSON.stringify(base.grid)
    const change = useCallback(
        (g: Grid) => {
            if (view || !gridSchema.safeParse(g).success) return
            op.current = ""
            set((h) => {
                if (JSON.stringify(h.items[h.index]) === JSON.stringify(g)) return h
                const items = [...h.items.slice(0, h.index + 1).slice(-99), g]
                return { items, index: items.length - 1 }
            })
        },
        [view],
    )
    function step(delta: number) {
        op.current = ""
        set((h) => ({ ...h, index: Math.min(h.items.length - 1, Math.max(0, h.index + delta)) }))
    }
    function leave() {
        if (!busy) {
            if (dirty) ask(true)
            else close()
        }
    }
    useEffect(() => {
        if (!dirty) return
        const guard = (e: BeforeUnloadEvent) => e.preventDefault()
        window.addEventListener("beforeunload", guard)
        return () => window.removeEventListener("beforeunload", guard)
    }, [dirty])
    const disabled = busy || paused || !name.trim() || view
    async function submit() {
        if (disabled) return
        fail("")
        op.current ||= randomId()
        try {
            const next = await save({ map: base, operation: op.current, action: "edit", name, grid })
            saved(next)
            rename(next.name)
            op.current = ""
        } catch (e) {
            fail((e as Error).message)
        }
    }
    return createPortal(
        <>
            <div className={mini ? "fixed bottom-3 left-3 z-[48]" : "pointer-events-none fixed inset-0 z-[48]"}>
                <GlassWindow
                    id={map.id}
                    title={`Mapa · ${name}`}
                    onClose={leave}
                    onFocus={() => {}}
                    isMinimized={mini}
                    onMinimize={() => minimize(!mini)}
                    zIndex={1}
                    initialPosition={position}
                    initialSize={{ width: "90vw", height: "calc(100dvh - 5rem - var(--view-as-banner-height, 0px))" }}
                    minSize={{ width: 480, height: 350 }}
                >
                    <div
                        className="@container flex h-full min-h-64 flex-col gap-2"
                        onKeyDown={(e) => {
                            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
                            if (e.key === "Escape") {
                                if (!control.current?.cancel()) leave()
                                return
                            }
                            if (!e.ctrlKey && !e.metaKey) return
                            if (e.key.toLowerCase() === "s") {
                                e.preventDefault()
                                void submit()
                            }
                            if (e.key.toLowerCase() === "z" && !busy) {
                                e.preventDefault()
                                step(e.shiftKey ? 1 : -1)
                            }
                        }}
                    >
                        <div className="flex flex-wrap gap-1">
                            {tools.map(([id, label, Icon]) => (
                                <Button
                                    key={id}
                                    title={label}
                                    aria-label={label}
                                    aria-pressed={tool === id}
                                    disabled={id === "align" && (view || !grid.enabled)}
                                    size="sm"
                                    variant={tool === id ? "default" : "ghost"}
                                    onClick={() => select(id)}
                                >
                                    <Icon />
                                    <span className="hidden @[850px]:inline">{label}</span>
                                </Button>
                            ))}
                            <Button
                                variant="ghost"
                                size="sm"
                                title="Ajustar à tela"
                                aria-label="Ajustar à tela"
                                onClick={() => control.current?.fit()}
                            >
                                <Scan />
                            </Button>
                            <Button variant="ghost" size="sm" aria-label="Desfazer" disabled={busy || !history.index} onClick={() => step(-1)}>
                                <Undo2 />
                            </Button>
                            <Button
                                variant="ghost"
                                size="sm"
                                aria-label="Refazer"
                                disabled={busy || history.index === history.items.length - 1}
                                onClick={() => step(1)}
                            >
                                <Redo2 />
                            </Button>
                            <Button
                                size="sm"
                                variant={panel ? "secondary" : "ghost"}
                                className="ml-auto"
                                aria-expanded={panel}
                                onClick={() => toggle(!panel)}
                            >
                                <SlidersHorizontal />
                                Grade
                            </Button>
                        </div>
                        <div className="relative flex min-h-0 flex-1 gap-3">
                            <div className={`flex min-w-0 flex-1 ${busy ? "pointer-events-none" : ""}`}>
                                <MapViewport
                                    map={base}
                                    grid={grid}
                                    tool={tool}
                                    change={change}
                                    camera={camera}
                                    control={control}
                                    zoom={zoom}
                                    coords={coords}
                                />
                            </div>
                            {panel && (
                                <aside className="absolute inset-y-0 right-0 w-72 max-w-full space-y-4 overflow-y-auto overscroll-contain rounded-xl border border-white/10 bg-slate-950/95 p-4 @[680px]:static @[680px]:bg-black/25">
                                    <label className="text-xs">
                                        Nome do mapa
                                        <Input
                                            disabled={busy || view}
                                            maxLength={120}
                                            value={name}
                                            onChange={(e) => {
                                                op.current = ""
                                                rename(e.target.value)
                                            }}
                                        />
                                    </label>
                                    <GridSettings disabled={view || busy} map={base} grid={grid} change={change} />
                                </aside>
                            )}
                        </div>
                        {(error || paused) && (
                            <p role="alert" className="text-xs text-amber-300">
                                {error || "Salvamento pausado até a reconexão."}
                            </p>
                        )}
                        <div className="flex flex-wrap items-center gap-1 text-xs">
                            <Button size="sm" variant="ghost" aria-label="Diminuir zoom" onClick={() => control.current?.zoom(0.8)}>
                                −
                            </Button>
                            <button title="Clique duas vezes para 100%" ref={zoom} onDoubleClick={() => control.current?.zoom(0)} />
                            <Button size="sm" variant="ghost" aria-label="Aumentar zoom" onClick={() => control.current?.zoom(1.25)}>
                                +
                            </Button>
                            <span className="hidden tabular-nums text-white/70 @[520px]:inline" ref={coords} />
                            <span className="ml-auto">{dirty ? "●" : `v${base.version}`}</span>
                            <Button size="sm" variant="ghost" onClick={leave}>
                                {view ? "Fechar" : "Cancelar"}
                            </Button>
                            {!view && (
                                <Button size="sm" disabled={disabled} onClick={() => void submit()}>
                                    {busy ? "Salvando…" : "Salvar"}
                                </Button>
                            )}
                        </div>
                    </div>
                </GlassWindow>
            </div>
            {confirm && (
                <ConfirmDialog
                    open
                    title="Descartar alterações do mapa?"
                    variant="destructive"
                    onOpenChange={ask}
                    confirmLabel="Descartar"
                    onConfirm={close}
                />
            )}
        </>,
        document.body,
    )
}
