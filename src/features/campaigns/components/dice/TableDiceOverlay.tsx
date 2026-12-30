import { useContext, useLayoutEffect, useRef, useState } from "react"
import { mountSharedSurface } from "@/features/dice-roller/visual/shared-surface"
import { AnimatePresence } from "framer-motion"
import { WindowMotion } from "@/components/motion/window-motion"
import { createPortal } from "react-dom"
import { HistoryButton, TableDiceHistory } from "./TableDiceHistory"
import { TableDiceResults } from "./TableDiceResults"
import { DiceContext, useCampaignDice, type TableDice } from "../../hooks/useCampaignDice"
import { closeDock } from "../../table/dock"
import { DicePresentation } from "../../dice/presentation"
import type { DiceLevel } from "../../engine/dice-effects"
import { DiceMapContext, useDiceCanvas, useDiceEffects } from "../../hooks/useDiceEffects"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useRoom } from "../../table/realtime/session"
import type { Control } from "../maps/MapViewport"
import type { Campaign } from "../../types"
import { TableDiceBar } from "@/features/campaigns/components/dice/TableDiceBar"

export function DiceProvider({ campaign, children }: { campaign: Campaign; children: React.ReactNode }) {
    const room = useRoom()
    const dice = useCampaignDice(campaign, room)
    return <DiceContext.Provider value={dice.history.lost || room?.observing ? null : dice}>{children}</DiceContext.Provider>
}
export function TableDiceOverlay({ control = null }: { control?: Control | null }) {
    const d = useContext(DiceContext)
    return (
        d && (
            <DiceMapContext.Provider value={control}>
                <WindowMotion>
                    <Stage d={d} />
                </WindowMotion>
            </DiceMapContext.Provider>
        )
    )
}
const dwellMs = 5000
/** Sem nada no palco por este tempo, o motor volta ao pool. Cobre rolagens em sequência sem trocar de motor. */
const idleMs = 5000
function Stage({ d }: { d: TableDice }) {
    const host = useRef<HTMLDivElement>(null)
    const { play, mark, shown: rows, show: set } = d
    const [history, show] = useState(false)
    const [target, setTarget] = useState<HTMLElement | null>(null)
    useLayoutEffect(() => setTarget(document.getElementById("campaign-history-controls")), [])
    const toggle = () => {
        closeDock("more")
        show((open) => !open)
    }
    const { compact, large } = useTableLayout(),
        // Qualidade Baixa usa o mesmo caminho de "reduzir movimento": o resultado oficial aparece na hora.
        { engine, effects, ceiling, numeric } = useDiceEffects(),
        [levels, setLevels] = useState<Record<string, DiceLevel>>({}),
        presentation = useRef<DicePresentation>(undefined),
        surface = useRef<ReturnType<typeof mountSharedSurface>>(undefined),
        held = useDiceCanvas(() => surface.current?.rest())
    const current = useRef({ ceiling, numeric })
    useLayoutEffect(() => {
        current.current = { ceiling, numeric }
        if (ceiling === "numeric") presentation.current?.conclude(numeric)
    }, [ceiling, numeric])
    useLayoutEffect(() => {
        const timers = new Set<number>()
        function reveal(rollId: string) {
            mark((prev) => prev.filter((id) => id !== rollId))
            const timer = window.setTimeout(() => {
                timers.delete(timer)
                set((prev) => prev.filter((r) => r.result.rollId !== rollId))
                setLevels((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== rollId)))
            }, dwellMs)
            timers.add(timer)
        }
        const stage = mountSharedSurface(host.current!, {
            table: true,
            idleMs,
            held,
            appeared: (rollId) => effects.started(rollId),
            removed: (rollId) => effects.removed(rollId),
            // Falha só do visual: `settled` libera o número oficial mesmo sem faces.
            error: () => {},
            settled: ({ rollId }, _, faces) => shows.settled(rollId, faces),
        })
        const shows = new DicePresentation(stage, effects, engine?.diceUsage, reveal)
        surface.current = stage
        presentation.current = shows
        play.current = (entry) => {
            set((prev) => [entry, ...prev])
            const level = shows.play(entry, dwellMs, current.current.ceiling, current.current.numeric)
            setLevels((prev) => ({ ...prev, [entry.result.rollId]: level }))
        }
        const off = engine?.resources.onStrain(() => stage.rest())
        return () => {
            off?.()
            play.current = null
            surface.current = presentation.current = undefined
            shows.dispose()
            timers.forEach((id) => window.clearTimeout(id))
            mark([])
            set([])
            setLevels({})
        }
    }, [play, mark, set, engine, effects, held])
    const results = <TableDiceResults stage={host} rows={rows} rolling={d.rolling} reduced={ceiling === "numeric"} levels={levels} secrecy={d.secrecy} />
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
