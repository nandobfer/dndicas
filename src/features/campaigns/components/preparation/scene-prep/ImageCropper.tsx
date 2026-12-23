"use client"

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Crop, EyeOff, Maximize, RotateCw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import type { Dimensions } from "../../../maps/schema"
import { PLACE_LIMITS } from "../../../scene-prep/constants"
import { clampRect, dragged, editText, isFull, turnArea, turned } from "../../../scene-prep/edit"
import { FULL, type Cover, type ImageEdit, type Rect } from "../../../scene-prep/schema"

const TOOLS = [
    { value: "area", label: "Recortar" },
    { value: "cover", label: "Cobrir" },
] as const
const MODES = [
    { value: "fill", label: "Cor da região" },
    { value: "blur", label: "Desfocar" },
] as const
const FIELDS = [
    ["x", "Esquerda"],
    ["y", "Topo"],
    ["w", "Largura"],
    ["h", "Altura"],
] as const
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
/** Menor arraste que conta como desenho: abaixo disso foi um toque. */
const TOUCH = 0.01
const STEP = 0.01

const box = ({ x, y, w, h }: Rect) => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` })
const inside = ({ x, y, w, h }: Rect, at: { x: number; y: number }) => at.x >= x && at.x <= x + w && at.y >= y && at.y <= y + h

type Gesture = { from: { x: number; y: number }; moving: Rect | null; at: { x: number; y: number } }

/** Recorte, giro e cobertura da imagem, por arraste, toque, teclado ou números. As áreas são frações da imagem já girada. */
export function ImageCropper({ src, alt, edit, onChange, suggested, disabled = false }: { src: string; alt: string; edit: ImageEdit; onChange: (edit: ImageEdit) => void; suggested?: Rect | null; disabled?: boolean }) {
    const id = useId()
    const surface = useRef<HTMLDivElement>(null)
    const [loaded, setLoaded] = useState<{ src: string; size: Dimensions | null } | null>(null)
    const [tool, setTool] = useState<"area" | "cover">("area")
    const [mode, setMode] = useState<Cover["mode"]>("fill")
    /** Cobertura que os números e as setas mudam. */
    const [picked, pick] = useState<number | null>(null)
    const [gesture, setGesture] = useState<Gesture | null>(null)
    const natural = loaded?.src === src ? loaded.size : undefined
    const size = natural ? turned(natural, edit.rotation) : null
    const cover = tool === "cover" && picked !== null ? edit.covers[picked] : undefined
    const target = tool === "area" ? edit.area : cover?.area
    const full = edit.covers.length >= PLACE_LIMITS.covers

    const setTarget = (area: Rect) => {
        if (tool === "area") onChange({ ...edit, area })
        else if (cover) onChange({ ...edit, covers: edit.covers.map((row, i) => (i === picked ? { ...row, area } : row)) })
    }
    const addCover = (area: Rect) => {
        if (full) return
        onChange({ ...edit, covers: [...edit.covers, { area, mode }] })
        pick(edit.covers.length)
    }
    const point = (event: PointerEvent) => {
        const rect = surface.current!.getBoundingClientRect()
        return { x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) }
    }
    const shown = (now: Gesture): Rect => (now.moving ? clampRect({ ...now.moving, x: now.moving.x + now.at.x - now.from.x, y: now.moving.y + now.at.y - now.from.y }) : dragged(now.from, now.at))
    const start = (event: PointerEvent<HTMLDivElement>) => {
        if (disabled || !size || gesture || event.button !== 0) return
        event.currentTarget.setPointerCapture?.(event.pointerId)
        const at = point(event)
        // Arrastar por dentro da seleção a move; por fora, desenha outra.
        const moving = target && !(tool === "area" && isFull(target)) && inside(target, at) ? target : null
        setGesture({ from: at, at, moving })
    }
    const finish = (event: PointerEvent<HTMLDivElement>) => {
        if (!gesture) return
        const now = { ...gesture, at: point(event) }
        setGesture(null)
        const drawn = Math.abs(now.at.x - now.from.x) > TOUCH || Math.abs(now.at.y - now.from.y) > TOUCH
        if (drawn) return now.moving || tool === "area" ? setTarget(shown(now)) : addCover(shown(now))
        if (tool !== "cover") return
        const hit = edit.covers.findLastIndex(({ area }) => inside(area, now.at))
        pick(hit < 0 ? null : hit)
    }
    const keys = (event: KeyboardEvent) => {
        const by = ARROWS[event.key]
        if (event.key === "Escape" && gesture) {
            event.stopPropagation()
            return setGesture(null)
        }
        if (disabled || !target || !by) return
        event.preventDefault()
        const [x, y] = [by[0] * STEP, by[1] * STEP]
        // Com Shift, as setas mudam o tamanho.
        if (event.shiftKey) setTarget(clampRect({ ...target, w: Math.min(1 - target.x, target.w + x), h: Math.min(1 - target.y, target.h + y) }))
        else setTarget(clampRect({ ...target, x: target.x + x, y: target.y + y }))
    }
    const rotate = () => onChange({ rotation: ((edit.rotation + 90) % 360) as ImageEdit["rotation"], area: isFull(edit.area) ? FULL : turnArea(edit.area), covers: edit.covers.map((row) => ({ ...row, area: turnArea(row.area) })) })
    const live = gesture && shown(gesture)
    const area = live && tool === "area" ? live : edit.area
    const sideways = edit.rotation % 180 !== 0

    return (
        <div className="space-y-3">
            <div role="toolbar" aria-label="Ferramentas da imagem" className="flex flex-wrap items-center gap-2">
                <OptionTabs
                    aria-label="O que fazer ao arrastar"
                    size="sm"
                    options={TOOLS}
                    value={tool}
                    disabled={disabled}
                    onChange={(next) => {
                        setTool(next)
                        pick(null)
                    }}
                />
                <Button size="sm" variant="outline" disabled={disabled || !size} onClick={rotate}>
                    <RotateCw aria-hidden /> Girar 90°
                </Button>
                {tool === "area" ? (
                    <Button size="sm" variant="ghost" disabled={disabled || isFull(edit.area)} onClick={() => onChange({ ...edit, area: FULL })}>
                        <Maximize aria-hidden /> Imagem inteira
                    </Button>
                ) : (
                    <>
                        <OptionTabs
                            aria-label="Como cobrir"
                            size="sm"
                            options={MODES}
                            value={cover?.mode ?? mode}
                            disabled={disabled}
                            onChange={(next) => {
                                setMode(next)
                                if (cover) onChange({ ...edit, covers: edit.covers.map((row, i) => (i === picked ? { ...row, mode: next } : row)) })
                            }}
                        />
                        <Button size="sm" variant="outline" disabled={disabled || full || !size} onClick={() => addCover({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 })}>
                            <EyeOff aria-hidden /> Nova cobertura
                        </Button>
                        {cover && (
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={disabled}
                                onClick={() => {
                                    onChange({ ...edit, covers: edit.covers.filter((_, i) => i !== picked) })
                                    pick(null)
                                }}
                            >
                                <Trash2 aria-hidden /> Remover cobertura
                            </Button>
                        )}
                    </>
                )}
                {suggested && tool === "area" && (
                    <Button size="sm" variant="outline" disabled={disabled} onClick={() => onChange({ ...edit, area: suggested })}>
                        <Crop aria-hidden /> Usar área sugerida
                    </Button>
                )}
            </div>
            {loaded?.src === src && !loaded.size ? (
                <p role="alert" className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    Não foi possível abrir esta imagem. Escolha outra origem.
                </p>
            ) : (
                <div className="grid place-items-center rounded-xl bg-black/40 p-2">
                    <div
                        ref={surface}
                        role="group"
                        tabIndex={disabled ? -1 : 0}
                        aria-label={tool === "area" ? "Área do recorte. Setas movem, Shift com setas muda o tamanho" : "Coberturas. Setas movem a escolhida, Shift com setas muda o tamanho"}
                        data-testid="image-cropper"
                        className={cn("relative touch-none select-none overflow-hidden rounded outline-none focus-visible:ring-2 focus-visible:ring-primary", !size && "min-h-48 w-full animate-pulse bg-white/5 motion-reduce:animate-none", !disabled && "cursor-crosshair")}
                        style={size ? { aspectRatio: `${size.width} / ${size.height}`, width: `min(100%, calc(55dvh * ${size.width / size.height}))` } : undefined}
                        onPointerDown={start}
                        onPointerMove={(event) => gesture && setGesture({ ...gesture, at: point(event) })}
                        onPointerUp={finish}
                        onPointerCancel={() => setGesture(null)}
                        onKeyDown={keys}
                    >
                        {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada */}
                        <img
                            src={src}
                            alt={alt}
                            draggable={false}
                            onLoad={(event) => setLoaded({ src, size: { width: event.currentTarget.naturalWidth || 1, height: event.currentTarget.naturalHeight || 1 } })}
                            onError={() => setLoaded({ src, size: null })}
                            className={cn("pointer-events-none absolute left-1/2 top-1/2 max-w-none", !size && "opacity-0")}
                            style={size ? { width: sideways ? `${(size.height / size.width) * 100}%` : "100%", height: sideways ? `${(size.width / size.height) * 100}%` : "100%", transform: `translate(-50%, -50%) rotate(${edit.rotation}deg)` } : undefined}
                        />
                        {size && (
                            <>
                                {edit.covers.map((row, i) => (
                                    <div key={i} data-testid="image-cover" aria-hidden className={cn("pointer-events-none absolute border border-dashed", row.mode === "fill" ? "bg-neutral-500" : "bg-white/10 backdrop-blur-md", i === picked && tool === "cover" ? "border-primary ring-2 ring-primary" : "border-white/60")} style={box(live && gesture?.moving && tool === "cover" && i === picked ? live : row.area)} />
                                ))}
                                {live && tool === "cover" && !gesture?.moving && <div aria-hidden className="pointer-events-none absolute border-2 border-primary bg-neutral-500/60" style={box(live)} />}
                                {!isFull(area) && <div data-testid="image-area" aria-hidden className="pointer-events-none absolute border-2 border-primary shadow-[0_0_0_9999px_rgb(0_0_0/0.6)]" style={box(area)} />}
                            </>
                        )}
                    </div>
                </div>
            )}
            {size && target && (
                <fieldset disabled={disabled} className="flex flex-wrap items-end gap-2">
                    <legend className="sr-only">{tool === "area" ? "Área do recorte em pixels" : "Cobertura em pixels"}</legend>
                    {FIELDS.map(([key, label]) => (
                        <Pixels key={key} id={`${id}-${key}`} label={label} value={target[key]} max={key === "x" || key === "w" ? size.width : size.height} onChange={(value) => setTarget(clampRect({ ...target, [key]: value }))} />
                    ))}
                </fieldset>
            )}
            <p role="status" className="text-xs text-white/60">
                {editText(edit)}
                {tool === "cover" && full && ` Limite de ${PLACE_LIMITS.covers} áreas cobertas.`}
            </p>
        </div>
    )
}

/** Uma medida em pixels, aplicada ao sair do campo ou com Enter. */
function Pixels({ id, label, value, max, onChange }: { id: string; label: string; value: number; max: number; onChange: (fraction: number) => void }) {
    const [typed, setTyped] = useState<string | null>(null)
    const apply = () => {
        if (typed?.trim()) onChange(Number(typed) / max)
        setTyped(null)
    }
    return (
        <label htmlFor={id} className="space-y-1 text-xs text-white/60">
            {label} (px)
            <Input id={id} inputMode="numeric" className="h-8 w-24 tabular-nums" value={typed ?? String(Math.round(value * max))} onChange={(event) => setTyped(event.target.value.replace(/\D/g, ""))} onBlur={apply} onKeyDown={(event) => event.key === "Enter" && apply()} />
        </label>
    )
}
