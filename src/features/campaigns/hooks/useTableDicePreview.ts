import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useReducedMotion } from "framer-motion"
import { useQuality } from "../table/quality"
import { mountPreview } from "@/features/dice-roller/visual/preview-surface"
import { previewLayout } from "@/features/dice-roller/visual/preview-layout"
import { physicalUnits } from "../dice/preview"
import type { TableDice } from "./useCampaignDice"

export function useTableDicePreview(d: TableDice) {
    const host = useRef<HTMLDivElement>(null),
        surface = useRef<ReturnType<typeof mountPreview> | null>(null)
    const [size, setSize] = useState([0, 0]),
        [status, set] = useState<"loading" | "ready" | "failed">("loading"),
        [hover, highlight] = useState("")
    const { effects } = useQuality()
    const reduced = useReducedMotion() || !effects.dice,
        { dice, mode } = d.draft
    const groups = useMemo(() => previewLayout(physicalUnits(dice, mode), size[0], size[1]), [dice, mode, size])
    useLayoutEffect(() => {
        const el = host.current!
        const measure = () => setSize([el.clientWidth, el.clientHeight])
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        surface.current = mountPreview(el, set)
        return () => {
            observer.disconnect()
            surface.current?.dispose()
        }
    }, [])
    useLayoutEffect(() => {
        surface.current?.update(
            groups.flatMap((g) =>
                g.models.map((m) => {
                    if (reduced) return m
                    if (d.submitting) return { ...m, y: m.y - 10, size: m.size * 0.72, angle: 0.26 }
                    return g.id === hover ? { ...m, y: m.y - 4, angle: -0.12 } : m
                }),
            ),
            d.color,
            !!reduced,
        )
    }, [groups, d.color, d.submitting, hover, reduced])
    return { host, groups, status, highlight }
}
