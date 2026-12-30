import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Slider } from "@/components/ui/opex/slider"
import { framedImage, normalizeFraming } from "../../tokens/geometry"
import { rotate, add } from "../../maps/geometry"
import { initialFrame, type View } from "../../tokens/schema"
import { useUpdateHold } from "@/features/desktop/update-activity"
export function TokenFramingEditor({
    item,
    save,
    label,
    disabled,
    onDirty,
}: {
    item: Pick<View, "image" | "name" | "rotation" | "flipX" | "framing" | "circle" | "color" | "size">
    save: (frame: View["framing"]) => void
    label?: string
    disabled?: boolean
    /** Há um enquadramento ainda não salvo. */
    onDirty?: (dirty: boolean) => void
}) {
    const [frame, set] = useState(item.framing),
        drag = useRef<{ x: number; y: number } | null>(null)
    const dirty = (Object.keys(initialFrame) as (keyof typeof frame)[]).some((key) => frame[key] !== item.framing[key])
    useUpdateHold("editing", dirty)
    useEffect(() => {
        onDirty?.(dirty)
        return () => onDirty?.(false)
    }, [dirty, onDirty])
    const [image, loaded] = useState({ width: 1, height: 1 })
    const unit = 120 / Math.max(item.size.width, item.size.height)
    const width = unit * item.size.width,
        height = unit * item.size.height
    const rect = framedImage(width, height, image, item.circle, frame)
    return (
        <div className="grid gap-2">
            <div
                className="relative mx-auto my-7 touch-none overflow-hidden bg-black/30"
                style={{
                    width,
                    height,
                    borderRadius: item.circle ? "50%" : 0,
                    outline: `2px solid ${item.color}`,
                    transform: `rotate(${item.rotation}deg)`,
                }}
                onPointerDown={(e) => {
                    if (disabled) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    drag.current = add(rotate({ x: e.clientX, y: e.clientY }, -item.rotation), rect, -1)
                }}
                onLostPointerCapture={() => (drag.current = null)}
                onPointerMove={(e) => {
                    if (drag.current) {
                        const p = rotate({ x: e.clientX, y: e.clientY }, -item.rotation)
                        set(
                            normalizeFraming({
                                ...frame,
                                offsetX: (p.x - drag.current.x) / width,
                                offsetY: (p.y - drag.current.y) / height,
                            }),
                        )
                    }
                }}
            >
                {/* eslint-disable-next-line @next/next/no-img-element -- imagem autenticada */}
                <img
                    alt={item.name}
                    draggable={false}
                    src={item.image}
                    className="absolute max-w-none cursor-move"
                    onLoad={({ currentTarget }) => loaded({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
                    style={{
                        width: rect.width,
                        height: rect.height,
                        left: (width - rect.width) / 2 + rect.x,
                        top: (height - rect.height) / 2 + rect.y,
                        transform: item.flipX ? "scaleX(-1)" : undefined,
                    }}
                />
            </div>
            <div className="space-y-1">
                <span className="flex justify-between text-xs font-semibold">
                    Escala <span className="tabular-nums text-muted-foreground">{Math.round(frame.scale * 100)}%</span>
                </span>
                <Slider
                    aria-label="Escala"
                    min={1}
                    max={10}
                    step={0.05}
                    value={frame.scale}
                    disabled={disabled}
                    formatValue={(scale) => `${Math.round(scale * 100)}%`}
                    onChange={(scale) => set(normalizeFraming({ ...frame, scale }))}
                />
            </div>
            <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => set(initialFrame)}>
                Restaurar enquadramento
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => save(frame)}>
                {label ?? "Salvar enquadramento"}
            </Button>
        </div>
    )
}
