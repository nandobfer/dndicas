import { useLayoutEffect, useRef, useState } from "react"
import type { Entry } from "../../dice/schema"
import { TableDiceResultCard } from "./TableDiceResultCard"

type Props = { rows: Entry[]; error: string; rolling: string[]; reduced: boolean }

export function TableDiceResults({ rows, error, rolling, reduced }: Props) {
    const strip = useRef<HTMLDivElement>(null)
    const content = useRef<HTMLDivElement>(null)
    const [overflow, setOverflow] = useState(false)
    useLayoutEffect(() => {
        const viewport = strip.current!
        const cards = content.current!
        // A altura natural inclui a quebra de linha, mas não o halo nem a animação de entrada.
        const measure = () => setOverflow(cards.offsetHeight > viewport.clientHeight)
        const observer = new ResizeObserver(measure)
        observer.observe(viewport)
        observer.observe(cards)
        measure()
        return () => observer.disconnect()
    }, [])

    return (
        <div
            ref={strip}
            aria-live="polite"
            className={`pointer-events-none absolute inset-x-14 top-0 z-10 max-h-[max(8rem,36%)] text-white ${overflow ? "overflow-y-auto overscroll-contain" : "overflow-visible"}`}
        >
            <div ref={content} className="flex flex-wrap items-start justify-center gap-2 py-2">
                {error && <p className="order-last rounded-xl bg-black/80 p-2 text-xs">{error}</p>}
                {rows.map((entry) => (
                    <TableDiceResultCard key={entry.result.rollId} entry={entry} rolling={rolling.includes(entry.result.rollId)} reduced={reduced} />
                ))}
            </div>
        </div>
    )
}
