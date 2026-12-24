"use client"

import { useEffect, useState } from "react"
import { useReducedMotion } from "framer-motion"
import { cn } from "@/lib/utils"

const STEP_MS = 220
const GAP = 4
const point = (degrees: number, radius: number) => {
    const angle = ((degrees - 90) * Math.PI) / 180
    return `${(50 + radius * Math.cos(angle)).toFixed(2)} ${(50 + radius * Math.sin(angle)).toFixed(2)}`
}
function wedge(index: number, total: number) {
    const size = 360 / total
    const [from, to] = [index * size + GAP / 2, (index + 1) * size - GAP / 2]
    const large = to - from > 180 ? 1 : 0
    return `M ${point(from, 46)} A 46 46 0 ${large} 1 ${point(to, 46)} L ${point(to, 18)} A 18 18 0 ${large} 0 ${point(from, 18)} Z`
}

/** Anda um segmento por vez até o valor novo. Com movimento reduzido, muda direto. */
function useStepped(value: number) {
    const reduced = useReducedMotion()
    const [shown, setShown] = useState(value)
    useEffect(() => {
        if (shown === value) return
        const timer = setTimeout(() => setShown((now) => (reduced ? value : now + Math.sign(value - now))), reduced ? 0 : STEP_MS)
        return () => clearTimeout(timer)
    }, [shown, value, reduced])
    return reduced ? value : shown
}

/** O relógio desenhado. `next` mostra até onde uma proposta o leva. */
export function ClockDial({ value, segments, next, color, className }: { value: number; segments: number; next?: number; color?: string; className?: string }) {
    const shown = useStepped(value)
    const label = `${value} de ${segments} segmentos${next === undefined || next === value ? "" : `, vai para ${next}`}`
    const [low, high] = [Math.min(value, next ?? value), Math.max(value, next ?? value)]
    return (
        <svg viewBox="0 0 100 100" role="img" aria-label={label} data-testid="clock-dial" data-value={shown} className={cn("size-16 shrink-0 text-primary", className)} style={color ? { color } : undefined}>
            {Array.from({ length: segments }, (_, i) => {
                const changing = next !== undefined && i >= low && i < high
                const filled = i < shown && !(changing && next < value)
                return <path key={i} d={wedge(i, segments)} fill="currentColor" fillOpacity={changing ? 0.4 : filled ? 1 : 0.1} stroke="currentColor" strokeOpacity={changing ? 1 : 0.45} strokeDasharray={changing ? "4 3" : undefined} strokeWidth={1.5} className="transition-[fill-opacity] duration-200 motion-reduce:transition-none" />
            })}
        </svg>
    )
}
