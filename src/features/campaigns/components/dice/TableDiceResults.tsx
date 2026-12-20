import { ChevronDown, ChevronUp } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/opex/button"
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

    function scrollPage(direction: number) {
        const viewport = strip.current!
        viewport.scrollTop += direction * Math.floor(viewport.clientHeight * 0.8)
    }

    return (
        <div
            ref={strip}
            aria-live="polite"
            className={`pointer-events-none absolute inset-x-14 top-0 z-10 max-h-[max(8rem,36%)] text-white ${overflow ? "overflow-y-auto overscroll-contain" : "overflow-visible"}`}
        >
            {overflow && (
                <div className="sticky top-2 z-10 flex h-0 justify-end">
                    <div className="pointer-events-auto flex h-fit flex-col rounded-xl bg-slate-950/95">
                        <Button size="icon" variant="ghost" aria-label="Ver resultados acima" onClick={() => scrollPage(-1)}>
                            <ChevronUp />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label="Ver resultados abaixo" onClick={() => scrollPage(1)}>
                            <ChevronDown />
                        </Button>
                    </div>
                </div>
            )}
            <div ref={content} className={`flex flex-wrap items-start justify-center gap-2 py-2 ${overflow ? "pr-10" : ""}`}>
                {error && <p className="order-last rounded-xl bg-black/80 p-2 text-xs">{error}</p>}
                {rows.map((entry) => (
                    <TableDiceResultCard key={entry.result.rollId} entry={entry} rolling={rolling.includes(entry.result.rollId)} reduced={reduced} />
                ))}
            </div>
        </div>
    )
}
