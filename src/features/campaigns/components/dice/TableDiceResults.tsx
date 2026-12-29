import { ChevronDown, ChevronUp } from "lucide-react"
import { useLayoutEffect, useRef, useState, type RefObject } from "react"
import { Button } from "@/components/ui/opex/button"
import type { Roll } from "../../dice/schema"
import type { DiceLevel } from "../../engine/dice-effects"
import { TableDiceResultCard } from "./TableDiceResultCard"

type Props = { stage: RefObject<HTMLElement | null>; rows: Roll[]; rolling: string[]; reduced: boolean; /** Nível com que cada resultado entrou. Sem registro, vale o completo. */ levels?: Readonly<Record<string, DiceLevel>>; secrecy?: (entry: Roll) => string | undefined }

function containsPoint(element: Element, { clientX, clientY }: WheelEvent) {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    return clientX >= left && clientX < right && clientY >= top && clientY < bottom
}

export function TableDiceResults({ stage, rows, rolling, reduced, levels, secrecy }: Props) {
    const strip = useRef<HTMLDivElement>(null)
    const content = useRef<HTMLDivElement>(null)
    const [overflow, setOverflow] = useState(false)
    useLayoutEffect(() => {
        const viewport = strip.current!
        const cards = content.current!
        // A linha das setas fica fora da altura medida e não reduz a largura dos cartões.
        const measure = () => setOverflow(cards.offsetHeight > viewport.clientHeight)
        const observer = new ResizeObserver(measure)
        observer.observe(viewport)
        observer.observe(cards)
        measure()
        return () => observer.disconnect()
    }, [])

    useLayoutEffect(() => {
        if (!overflow) return
        const viewport = strip.current!
        const cards = content.current!
        const map = stage.current?.closest('[data-map-overlay="dice"]')?.parentElement
        if (!map) return

        // O canvas continua recebendo o arraste. Intercepte só a roda sobre cartões visíveis, antes do zoom.
        function onWheel(event: WheelEvent) {
            if (!(event.target instanceof HTMLCanvasElement) || event.target.parentElement !== map) return
            if (!event.deltaY || !containsPoint(viewport, event)) return
            if (![...cards.querySelectorAll("[data-launch]")].some((card) => containsPoint(card, event))) return
            event.preventDefault()
            event.stopPropagation()
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1
            viewport.scrollTop += event.deltaY * unit
        }
        map.addEventListener("wheel", onWheel, { capture: true, passive: false })
        return () => map.removeEventListener("wheel", onWheel, true)
    }, [overflow, stage])

    function scrollPage(direction: number) {
        const viewport = strip.current!
        const controls = viewport.querySelector<HTMLElement>("[role=group]")
        viewport.scrollTop += direction * Math.floor((viewport.clientHeight - (controls?.offsetHeight ?? 0)) * 0.8)
    }

    return (
        <div
            ref={strip}
            aria-live="polite"
            className={`pointer-events-none absolute inset-x-14 top-[var(--table-top,0px)] z-10 max-h-[max(8rem,36%)] text-white ${overflow ? "overflow-y-auto overscroll-contain [scrollbar-width:none]" : "overflow-visible"}`}
        >
            {overflow && (
                <div className="sticky top-0 z-10 flex justify-end">
                    <div role="group" aria-label="Navegar pelos resultados" className="pointer-events-auto flex rounded-xl bg-slate-950/95">
                        <Button size="icon" variant="ghost" aria-label="Ver resultados acima" onClick={() => scrollPage(-1)}>
                            <ChevronUp />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label="Ver resultados abaixo" onClick={() => scrollPage(1)}>
                            <ChevronDown />
                        </Button>
                    </div>
                </div>
            )}
            <div ref={content} className="flex flex-wrap items-start justify-center gap-2 py-2">
                {rows.map((entry) => (
                    <TableDiceResultCard
                        key={entry.result.rollId}
                        entry={entry}
                        rolling={rolling.includes(entry.result.rollId)}
                        reduced={reduced}
                        level={levels?.[entry.result.rollId]}
                        secrecy={secrecy?.(entry)}
                    />
                ))}
            </div>
        </div>
    )
}
