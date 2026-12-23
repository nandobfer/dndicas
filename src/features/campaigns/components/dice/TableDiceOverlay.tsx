import { useContext, useLayoutEffect, useRef, useState } from "react"
import { mountSharedSurface } from "@/features/dice-roller/visual/shared-surface"
import { AnimatePresence, useReducedMotion } from "framer-motion"
import { WindowMotion } from "@/components/motion/window-motion"
import { createPortal } from "react-dom"
import { HistoryButton, TableDiceHistory } from "./TableDiceHistory"
import { TableDiceResults } from "./TableDiceResults"
import { DiceContext, useCampaignDice, type TableDice } from "../../hooks/useCampaignDice"
import { closeDock } from "../../table/dock"
import { useQuality } from "../../table/quality"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useRoom } from "../../table/realtime/session"
import type { Campaign } from "../../types"
import type { Entry } from "../../dice/schema"
import { TableDiceBar } from "@/features/campaigns/components/dice/TableDiceBar"

export function DiceProvider({ campaign, children }: { campaign: Campaign; children: React.ReactNode }) {
    const room = useRoom()
    const dice = useCampaignDice(campaign, room)
    return <DiceContext.Provider value={dice.history.lost || room?.observing ? null : dice}>{children}</DiceContext.Provider>
}
export function TableDiceOverlay() {
    const d = useContext(DiceContext)
    return (
        d && (
            <WindowMotion>
                <Stage d={d} />
            </WindowMotion>
        )
    )
}
const dwellMs = 5000
function Stage({ d }: { d: TableDice }) {
    const host = useRef<HTMLDivElement>(null),
        [rows, set] = useState<Entry[]>([]),
        [error, warn] = useState("")
    const { play, mark } = d
    const [history, show] = useState(false)
    const [target, setTarget] = useState<HTMLElement | null>(null)
    useLayoutEffect(() => setTarget(document.getElementById("campaign-history-controls")), [])
    const toggle = () => {
        closeDock("more")
        show((open) => !open)
    }
    const { compact, large } = useTableLayout(),
        { effects } = useQuality(),
        // Qualidade Baixa usa o mesmo caminho de "reduzir movimento": o resultado oficial aparece na hora.
        reduced = useReducedMotion() || !effects.dice
    const instant = useRef(reduced)
    useLayoutEffect(() => {
        instant.current = reduced
    }, [reduced])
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
            table: true,
            error: warn,
            ready: () => warn(""),
            settled: ({ rollId }, _, faces) => {
                if (!faces) warn("Visual 3D indisponível. Confira o resultado numérico.")
                reveal(rollId)
            },
        })
        play.current = (entry) => {
            set((prev) => [entry, ...prev])
            if (instant.current || !entry.result.terms.length) return reveal(entry.result.rollId)
            surface.roll(entry.result, { color: entry.author.primaryColor, dwellMs })
        }
        return () => {
            play.current = null
            surface.dispose()
            timers.forEach((id) => window.clearTimeout(id))
            mark([])
        }
    }, [play, mark])
    const results = <TableDiceResults stage={host} rows={rows} error={error} rolling={d.rolling} reduced={!!reduced} secrecy={d.secrecy} />
    return (
        <>
            <div ref={host} data-official className="absolute inset-x-16 [html[data-table-compact]_&]:inset-x-2 top-[18%] bottom-[min(36%,14rem)]" />
            {/* No celular e no tablet a ficha encobre o mapa: o resultado sai para uma camada acima dela. */}
            {compact || large
                ? createPortal(
                      <div data-table-results data-touch-targets className="pointer-events-none fixed z-50">
                          {results}
                      </div>,
                      document.body,
                  )
                : results}
            {target && createPortal(<HistoryButton open={history} toggle={toggle} />, target)}
            <TableDiceBar d={d} active={!!rows.length} history={history} toggleHistory={toggle} />
            <AnimatePresence>{history && <TableDiceHistory d={d} close={() => show(false)} />}</AnimatePresence>
        </>
    )
}
