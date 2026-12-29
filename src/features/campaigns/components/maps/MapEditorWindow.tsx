import { useState, useRef, useEffect, useCallback, useId } from "react"
import { createPortal } from "react-dom"
import { usePortalHost } from "@/components/ui/portal-host"
import { Hand, MousePointer2, Scan, Grid2X2, Magnet, SlidersHorizontal, Undo2, Redo2 } from "lucide-react"
import { GlassWindow } from "@/components/ui/glass-window"
import { WINDOW_OPEN_TOP } from "@/components/ui/glass-window-bounds"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { useMinimizedWindow } from "@/core/context/minimized-windows"
import { randomId } from "@/lib/random-id"
import { MapConflict, type SaveMap } from "../../hooks/useCampaignMaps"
import { Checkbox } from "@/core/ui/checkbox"
import { gridSchema, type Grid, type MapItem } from "../../maps/schema"
import type { Camera } from "../../maps/geometry"
import type { Tool } from "../../maps/renderer"
import { MapViewport, type Control } from "./MapViewport"
import { MapVideoControls } from "./MapVideoControls"
import { useLocalPlayback } from "../../hooks/useMapPlayback"
import { GridSettings } from "./GridSettings"
import { useCompactWindows } from "../../hooks/useTableShell"
import { CoveredWindows } from "../table/CoveredWindows"
import { reveal, showWindow, useCoverable, useWindowLayer } from "../table/window-layer"
import { useUpdateHold } from "@/features/desktop/update-activity"

export type { Control } from "./MapViewport"
const tools = [
    ["select", "Selecionar", MousePointer2],
    ["move", "Mover", Hand],
    ["align", "Alinhar grade", Grid2X2],
    ["snap", "Testar encaixe", Magnet],
] as const
export default function MapEditorWindow({
    map,
    save,
    reload,
    onControl,
    close,
    paused,
    busy,
    view,
}: {
    map: MapItem
    save: SaveMap
    reload: (id: string) => Promise<MapItem>
    onControl?: (control: Control | null) => void
    close: () => void
    paused: boolean
    busy: boolean
    view: boolean
}) {
    const id = useId(),
        { layer } = useWindowLayer("preparation", id)
    const [base, saved] = useState(map),
        [name, rename] = useState(map.name),
        [mini, minimize] = useState(false),
        [panel, toggle] = useState(() => window.innerWidth >= 800),
        [confirm, ask] = useState(false),
        [error, fail] = useState(""),
        [tool, select] = useState<Tool>("move")
    const [history, set] = useState({ items: [map.grid], index: 0 }),
        grid = history.items[history.index]
    const root = useRef<HTMLDivElement>(null)
    const restored = useRef(false)
    useEffect(() => {
        if (mini) return
        const again = restored.current
        restored.current = false
        return showWindow("preparation", again ? id : null)
    }, [mini, id])
    useCoverable(root, id, `Mapa · ${name}`, !mini)
    const [position] = useState(() => ({ x: window.innerWidth * 0.05, y: WINDOW_OPEN_TOP }))
    const camera = useRef<Camera | null>(null),
        control = useRef<Control | null>(null),
        zoom = useRef<HTMLButtonElement>(null),
        coords = useRef<HTMLSpanElement>(null),
        op = useRef("")
    const [invalid, validate] = useState<Record<string, string>>({}),
        [approve, mark] = useState(false)
    const [conflict, block] = useState(false),
        [current, review] = useState<MapItem>(),
        [loading, load] = useState(false),
        [loaded, ready] = useState(false),
        [compare, showCurrent] = useState(false)
    const [attached, attach] = useState<Control | null>(null)
    const playback = useLocalPlayback(attached, (current ?? base).video)
    const mount = useCallback(
        (next: Control | null) => {
            attach(next)
            onControl?.(next)
        },
        [onControl],
    )
    const invalidFields = Object.keys(invalid)
    const changed = JSON.stringify(grid) !== JSON.stringify(base.grid)
    const dirty = name !== base.name || changed || approve || invalidFields.length > 0
    useUpdateHold("map", dirty || busy)
    const displayed = current ?? base
    function report(key: string, text?: string) {
        validate((prev) => {
            const next = { ...prev }
            if (text === undefined) delete next[key]
            else next[key] = text
            return next
        })
    }
    async function refresh() {
        load(true)
        fail("")
        try {
            const latest = await reload(base.id)
            if (latest.status === "archived") {
                fail("O mapa foi arquivado. Restaure-o para continuar.")
                return
            }
            if (latest.versionId !== base.versionId) {
                ready(false)
                camera.current = null
            }
            showCurrent(false)
            review(latest)
        } catch (e) {
            fail((e as Error).message)
        } finally {
            load(false)
        }
    }
    function rebase() {
        if (!current || !loaded) return
        if (name === base.name) rename(current.name)
        const sameGrid = JSON.stringify(grid) === JSON.stringify(current.grid)
        if (!changed && !sameGrid) set({ items: [current.grid], index: 0 })
        mark((changed || approve) && !current.calibrated && sameGrid)
        saved(current)
        review(undefined)
        showCurrent(false)
        block(false)
        fail("")
        op.current = ""
    }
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
    const disabled = busy || paused || !name.trim() || view || conflict || !!invalidFields.length || !dirty || !loaded
    async function submit() {
        if (disabled) return
        fail("")
        op.current ||= randomId()
        try {
            const next = await save({
                map: base,
                operation: op.current,
                action: "edit",
                ...(name !== base.name ? { name } : {}),
                ...(changed || approve ? { grid } : {}),
            })
            saved(next)
            mark(false)
            rename(next.name)
            op.current = ""
        } catch (e) {
            if (e instanceof MapConflict) block(true)
            fail((e as Error).message)
        }
    }
    const docked = useCompactWindows()
    const host = usePortalHost()
    const restore = () => {
        restored.current = true
        reveal(root.current, () => minimize(false))
    }
    useMinimizedWindow({
        id,
        title: `Mapa · ${name}`,
        minimized: mini,
        restore,
        close: () => {
            if (busy || dirty) restore()
            leave()
        },
    })
    return createPortal(
        <>
            <div ref={root} data-window-group="preparation" data-window-id={id} data-touch-targets hidden={mini} className={`pointer-events-none fixed inset-0 ${layer} ${docked ? "safe-window-layer" : ""}`}>
                <GlassWindow
                    docked={docked}
                    id={map.id}
                    title={`Mapa · ${name}`}
                    actions={<CoveredWindows id={id} />}
                    onClose={leave}
                    onFocus={() => {}}
                    onMinimize={() => minimize(true)}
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
                            {displayed.video && <MapVideoControls playback={playback} commands />}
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
                                    autoFocus
                                    key={displayed.versionId}
                                    map={displayed}
                                    grid={compare && current ? current.grid : grid}
                                    tool={compare ? "move" : tool}
                                    whole={ready}
                                    onControl={mount}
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
                                    <GridSettings
                                        disabled={view || busy || compare}
                                        map={displayed}
                                        grid={compare && current ? current.grid : grid}
                                        change={change}
                                        invalid={invalid}
                                        report={report}
                                    />
                                    {!view && !base.calibrated && !changed && !current && (
                                        <label className="flex items-center gap-2 text-xs">
                                            <Checkbox
                                                checked={approve}
                                                disabled={busy}
                                                onCheckedChange={(v) => {
                                                    mark(v === true)
                                                    op.current = ""
                                                }}
                                            />
                                            Confirmar calibração atual
                                        </label>
                                    )}
                                </aside>
                            )}
                        </div>
                        {invalidFields.length > 0 && !panel && <p role="alert">Abra Grade para corrigir os campos inválidos.</p>}
                        {conflict && (
                            <div className="flex max-h-32 flex-wrap items-center gap-2 overflow-auto text-xs">
                                {!current ? (
                                    <Button size="sm" disabled={loading || paused} onClick={() => void refresh()}>
                                        {loading ? "Carregando…" : "Recarregar sem perder rascunho"}
                                    </Button>
                                ) : (
                                    <>
                                        <p>
                                            v{current.version} · {current.name} · {current.width} × {current.height} px. Confira o alinhamento
                                            sobre a imagem atual antes de salvar. {compare ? "Exibindo grade salva." : "Exibindo seu rascunho."}
                                        </p>
                                        <Button size="sm" variant="secondary" onClick={() => showCurrent(!compare)}>
                                            {compare ? "Ver meu rascunho" : "Ver grade salva"}
                                        </Button>
                                        <Button size="sm" disabled={!loaded || compare} onClick={rebase}>
                                            Usar revisão atual e manter rascunho
                                        </Button>
                                    </>
                                )}
                            </div>
                        )}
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
        host ?? document.body,
    )
}
