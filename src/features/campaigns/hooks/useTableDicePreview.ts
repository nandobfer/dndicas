import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react"
import { mountPreview } from "@/features/dice-roller/visual/preview-surface"
import { previewLayout } from "@/features/dice-roller/visual/preview-layout"
import { physicalUnits } from "../dice/preview"
import type { TableDice } from "./useCampaignDice"
import { useDiceCanvas, useDiceEffects } from "./useDiceEffects"

export function useTableDicePreview(d: TableDice) {
    const host = useRef<HTMLDivElement>(null),
        surface = useRef<ReturnType<typeof mountPreview> | null>(null)
    const [size, setSize] = useState([0, 0]),
        [status, set] = useState<"loading" | "ready" | "failed">("loading"),
        [hover, highlight] = useState("")
    const { engine, level, limited } = useDiceEffects(),
        /** Cedeu o motor por falta de memória. As miniaturas ficam até a próxima composição. */
        [ceded, cede] = useState(false),
        yieldBox = useCallback(() => {
            // Descarta em vez de devolver: o pool guardaria a mesma memória.
            surface.current?.dispose(true)
            cede(true)
        }, [cede]),
        held = useDiceCanvas(yieldBox)
    const modeled = level !== "numeric" && !limited && !ceded,
        reduced = level !== "full",
        { dice, mode } = d.draft
    const groups = useMemo(() => previewLayout(physicalUnits(dice, mode), size[0], size[1]), [dice, mode, size])
    useLayoutEffect(() => {
        const el = host.current!
        const measure = () => setSize([el.clientWidth, el.clientHeight])
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [])
    useLayoutEffect(() => engine?.resources.onStrain(yieldBox), [engine, yieldBox])
    // Sem modelos, ficam as miniaturas, e nenhum motor é reservado.
    useLayoutEffect(() => {
        if (!modeled) return
        const preview = (surface.current = mountPreview(host.current!, set, held))
        return () => {
            surface.current = null
            preview.dispose()
            set("loading")
        }
    }, [modeled, held])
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
            reduced,
        )
    }, [groups, d.color, d.submitting, hover, reduced, modeled])
    return { host, groups, status, highlight }
}
