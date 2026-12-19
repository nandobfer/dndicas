import { useRef, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { normalizeFraming } from "../../tokens/geometry"
import { initialFrame, type View } from "../../tokens/schema"
export function TokenFramingEditor({ item, save }: { item: View; save: (frame: View["framing"]) => void }) {
    const [frame, set] = useState(item.framing),
        drag = useRef<{ x: number; y: number } | null>(null)
    return (
        <div className="grid gap-2">
            <div
                className="mx-auto size-32 touch-none overflow-hidden rounded-full border-4 bg-black/30"
                style={{ borderColor: item.color }}
                onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId)
                    drag.current = { x: e.clientX - frame.offsetX * 120, y: e.clientY - frame.offsetY * 120 }
                }}
                onLostPointerCapture={() => (drag.current = null)}
                onPointerMove={(e) => {
                    if (drag.current)
                        set(
                            normalizeFraming({
                                ...frame,
                                offsetX: (e.clientX - drag.current.x) / 120,
                                offsetY: (e.clientY - drag.current.y) / 120,
                            }),
                        )
                }}
            >
                {/* eslint-disable-next-line @next/next/no-img-element -- imagem autenticada */}
                <img
                    alt={item.name}
                    draggable={false}
                    src={item.image}
                    className="size-full cursor-move object-cover"
                    style={{ transform: `translate(${100 * frame.offsetX}%,${100 * frame.offsetY}%) scale(${frame.scale})` }}
                />
            </div>
            <label>
                Escala{" "}
                <input
                    className="w-full accent-primary"
                    type="range"
                    min={1}
                    max={10}
                    step={0.05}
                    value={frame.scale}
                    onChange={(e) => set(normalizeFraming({ ...frame, scale: +e.target.value }))}
                />
            </label>
            <Button variant="ghost" onClick={() => set(initialFrame)}>
                Restaurar enquadramento
            </Button>
            <Button onClick={() => save(frame)}>Salvar enquadramento</Button>
        </div>
    )
}
