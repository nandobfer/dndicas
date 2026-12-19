import { useContext, useLayoutEffect, useRef, useState } from "react"
import { mountSharedSurface } from "@/features/dice-roller/visual/shared-surface"
import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import { diceFormula } from "@/features/dice-roller/dice-breakdown"
import { DiceContext, useCampaignDice, type TableDice } from "../../hooks/useCampaignDice"
import { useRoom } from "../../table/realtime/session"
import type { Campaign } from "../../types"
import type { Entry } from "../../dice/schema"
import { TableDiceBar } from "./TableDiceBar"
import { authorStyle } from "./author-style"

export function DiceProvider({ campaign, children }: { campaign: Campaign; children: React.ReactNode }) {
    const dice = useCampaignDice(campaign, useRoom())
    return <DiceContext.Provider value={dice.history.lost ? null : dice}>{children}</DiceContext.Provider>
}
export function TableDiceOverlay() {
    const d = useContext(DiceContext)
    return d && <Stage d={d} />
}
const dwellMs = 5000
function Stage({ d }: { d: TableDice }) {
    const host = useRef<HTMLDivElement>(null),
        [rows, set] = useState<Entry[]>([]),
        [error, warn] = useState("")
    const { play, mark } = d
    useLayoutEffect(() => {
        const timers = new Set<number>()
        function reveal(rollId: string) {
            mark((prev) => prev.filter((id) => id !== rollId))
            const timer = window.setTimeout(() => {
                timers.delete(timer)
                set((prev) => prev.filter((r) => r.result.rollId !== rollId))
            }, dwellMs)
            timers.add(timer)
        }
        const surface = mountSharedSurface(host.current!, {
            error: warn,
            ready: () => warn(""),
            settled: ({ rollId }, _, faces) => {
                if (!faces) warn("Visual 3D indisponível. Confira o resultado numérico.")
                reveal(rollId)
            },
        })
        play.current = (entry) => {
            set((prev) => [entry, ...prev])
            if (!entry.result.terms.length) return reveal(entry.result.rollId)
            surface.roll(entry.result, { color: entry.author.primaryColor, dwellMs })
        }
        return () => {
            play.current = null
            surface.dispose()
            timers.forEach((id) => window.clearTimeout(id))
            mark([])
        }
    }, [play, mark])
    return (
        <>
            <div ref={host} className="absolute inset-0" />
            <div
                aria-live="polite"
                className="absolute inset-x-16 top-2 z-10 flex max-h-[30%] flex-wrap justify-center gap-1 overflow-hidden"
            >
                {error && <p className="rounded-lg bg-black/80 p-1 text-xs text-white">{error}</p>}
                {rows.map(({ author, result,label }) => (
                    <div
                        key={result.rollId}
                        data-launch={result.rollId}
                        style={authorStyle(author.primaryColor)}
                        className="flex max-w-full items-center gap-2 rounded-xl px-3 py-1 text-sm font-semibold shadow-lg"
                    >
                        <span className="truncate" title={`${author.name} · ${diceFormula(result)}`}>{label&&`${label} · `}{author.name} · {diceFormula(result)}</span>
                        {d.rolling.includes(result.rollId) ? (
                            "Rolando…"
                        ) : (
                            <span className="pointer-events-auto shrink-0">
                                <DiceResultTooltip roll={result}>
                                    <b className="text-xl">{result.total}</b>
                                </DiceResultTooltip>
                            </span>
                        )}
                    </div>
                ))}
            </div>
            <TableDiceBar d={d} />
        </>
    )
}
