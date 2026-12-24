"use client"

import { useState } from "react"
import { Button } from "@/components/ui/opex/button"

/** Lista longa aos poucos. `until`: posição que precisa aparecer de qualquer jeito. */
export function useShown<T>(items: readonly T[], step: number, until = -1) {
    const [size, setSize] = useState(step)
    const shown = items.slice(0, Math.max(size, until + 1))
    return { shown, left: items.length - shown.length, more: () => setSize(shown.length + step), reset: () => setSize(step) }
}

export function ShowMore({ left, onClick }: { left: number; onClick: () => void }) {
    if (left <= 0) return null
    return (
        <div className="flex justify-center">
            <Button size="sm" variant="outline" onClick={onClick}>
                Mostrar mais ({left})
            </Button>
        </div>
    )
}
