"use client"

import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react"
import { DoorOpen, MapPin, Spline, Square, TriangleAlert } from "lucide-react"
import { cn } from "@/lib/utils"
import { MARK_SHAPE_LABELS, type MarkShape } from "../../atlas/constants"
import { anchorOf, visibleLabels } from "../../atlas/geometry"
import type { AtlasMarkDto } from "../../atlas/types"
import { KIND_ICONS } from "../../journal/entity-visuals"
import { worldToScreen, type Camera } from "../../maps/geometry"

export interface PinsHandle {
    /** Acompanha a câmera sem renderizar de novo. */
    place: (camera: Camera) => void
}

/** Largura aproximada do rótulo: medir 300 deles a cada quadro travaria o celular. */
const labelBox = (shape: MarkShape, title: string, x: number, y: number) => {
    const width = Math.min(150, title.length * (shape === "label" ? 8 : 6.6) + 14)
    // O rótulo solto fica sobre o próprio ponto; os outros, abaixo do botão.
    return { x: x - width / 2, y: shape === "label" ? y - 9 : y + 18, width, height: 18 }
}

/** O botão diz o que é, o nome e, para o mestre, o que os jogadores não veem. */
const nameOf = (mark: AtlasMarkDto) => `${mark.title || MARK_SHAPE_LABELS[mark.shape]}${mark.master?.visibility.mode === "master" ? ", só mestre" : ""}`

/**
 * Pontos, áreas, caminhos e rótulos como botões HTML sobre o canvas: teclado, leitor de tela e toque funcionam sem reimplementar
 * nada. O desenho das áreas e dos caminhos fica no canvas.
 */
export function AtlasPins({ marks, selected, inside, disabled, onSelect, ref }: { marks: readonly AtlasMarkDto[]; selected: string | null; /** Registros que têm um mapa interno. */ inside: ReadonlySet<string>; disabled: boolean; onSelect: (mark: AtlasMarkDto) => void; ref: Ref<PinsHandle> }) {
    const buttons = useRef(new Map<string, HTMLButtonElement>())
    const last = useRef<Camera | null>(null)
    // O escolhido e os lugares com mapa têm prioridade no espaço dos rótulos.
    const ranked = useMemo(() => {
        const rank = (mark: AtlasMarkDto) => (mark.id === selected ? 0 : mark.entryId && inside.has(mark.entryId) ? 1 : 2)
        return [...marks].sort((a, b) => rank(a) - rank(b)).map((mark) => ({ id: mark.id, shape: mark.shape, title: mark.title, at: anchorOf(mark.shape, mark.points) }))
    }, [marks, selected, inside])
    const place = (camera: Camera) => {
        last.current = camera
        const spots = ranked.map(({ at, ...mark }) => ({ ...mark, at: worldToScreen(camera, at) }))
        const shown = visibleLabels(spots.map(({ shape, title, at }) => labelBox(shape, title, at.x, at.y)))
        spots.forEach(({ id, at }, i) => {
            const button = buttons.current.get(id)
            if (!button) return
            button.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`
            button.dataset.label = shown[i] ? "on" : "off"
        })
    }
    useImperativeHandle(ref, () => ({ place }))
    useEffect(() => {
        if (last.current) place(last.current)
    })
    return (
        <ul aria-label="Itens do mapa" className={cn("absolute inset-0 list-none", disabled && "opacity-50")}>
            {marks.map((mark) => {
                const Icon = mark.kind ? KIND_ICONS[mark.kind] : mark.shape === "area" ? Square : mark.shape === "path" ? Spline : MapPin
                const chosen = mark.id === selected
                const warned = mark.master && (mark.master.missing || mark.master.entryHidden || mark.master.placeHidden)
                return (
                    <li key={mark.id} className="contents">
                        <button
                            ref={(node) => {
                                if (node) buttons.current.set(mark.id, node)
                                else buttons.current.delete(mark.id)
                            }}
                            type="button"
                            disabled={disabled}
                            aria-pressed={chosen}
                            aria-label={nameOf(mark)}
                            onClick={() => onSelect(mark)}
                            className={cn(
                                "group absolute left-0 top-0 flex size-8 items-center justify-center rounded-full outline-none will-change-transform pointer-coarse:size-11",
                                disabled ? "pointer-events-none" : "pointer-events-auto",
                                chosen ? "z-20" : "z-10 hover:z-20 focus-visible:z-20",
                            )}
                        >
                            {mark.shape !== "label" && (
                                <span
                                    style={{ borderColor: mark.color }}
                                    className={cn(
                                        "relative grid size-7 place-items-center rounded-full border-2 bg-slate-950/90 text-white shadow-lg transition-transform motion-reduce:transition-none group-focus-visible:ring-2 group-focus-visible:ring-primary",
                                        (mark.shape === "area" || mark.shape === "path") && "size-5",
                                        chosen && "scale-125 ring-2 ring-white",
                                        mark.master?.visibility.mode === "master" && "border-dashed",
                                    )}
                                >
                                    <Icon className={mark.shape === "point" ? "size-3.5" : "size-3"} aria-hidden />
                                    {mark.entryId && inside.has(mark.entryId) && <DoorOpen className="absolute -right-2 -top-2 size-4 rounded-full bg-primary p-0.5 text-primary-foreground" aria-hidden />}
                                    {warned && <TriangleAlert className="absolute -left-2 -top-2 size-4 text-amber-300" aria-hidden />}
                                </span>
                            )}
                            {mark.title && (
                                <span
                                    style={mark.shape === "label" ? { color: mark.color } : undefined}
                                    className={cn(
                                        "pointer-events-none absolute left-1/2 max-w-[150px] -translate-x-1/2 truncate rounded px-1.5 text-[11px] font-semibold leading-[18px] text-white transition-opacity motion-reduce:transition-none",
                                        "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[label=on]:opacity-100",
                                        mark.shape === "label" ? "rounded-md text-sm [text-shadow:0_1px_3px_#000,0_0_6px_#000] group-focus-visible:ring-2 group-focus-visible:ring-primary" : "top-1/2 mt-[18px] bg-slate-950/80",
                                        chosen && "opacity-100 ring-1 ring-white/60",
                                    )}
                                >
                                    {mark.title}
                                </span>
                            )}
                        </button>
                    </li>
                )
            })}
        </ul>
    )
}
