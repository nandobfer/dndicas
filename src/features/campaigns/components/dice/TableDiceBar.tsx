import { useState, useLayoutEffect, useRef } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ChevronDown, History } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { registerTableDice } from "@/features/dice-roller/components/table-dice-fab"
import type { TableDice } from "../../hooks/useCampaignDice"
import { TableDicePicker } from "./TableDicePicker"
import { TableDiceComposition } from "./TableDiceComposition"
import { TableDiceModifierEditor } from "./TableDiceModifierEditor"
import { TableDiceStandby } from "./TableDiceStandby"

const panel =
    "pointer-events-auto max-w-full overflow-y-auto overscroll-contain rounded-2xl border border-white/20 bg-slate-950/75 p-1.5 shadow-xl backdrop-blur-xl"

type Props = { d: TableDice; active: boolean; history: boolean; toggleHistory: () => void }

export function TableDiceBar({ d, active, history, toggleHistory }: Props) {
    const [fold, toggle] = useState(false),
        [editor, open] = useState<number | null>(null)
    const ref = useRef<HTMLDivElement>(null),
        [height, measure] = useState(0)
    useLayoutEffect(() => {
        const bar = ref.current!
        const viewport = bar.parentElement?.offsetParent
        const resize = () => {
            measure(bar.offsetHeight)
            const used = bar.offsetHeight + (parseFloat(getComputedStyle(bar.parentElement!).bottom) || 0) + 16
            const space = (viewport?.clientHeight || window.innerHeight) - used
            bar.style.setProperty("--editor-space", `${Math.max(100, space)}px`)
            if (viewport instanceof HTMLElement) viewport.style.setProperty("--dice-space", `${used}px`)
        }
        const observer = new ResizeObserver(resize)
        observer.observe(bar)
        if (viewport) observer.observe(viewport)
        resize()
        return () => observer.disconnect()
    }, [])
    useLayoutEffect(() => {
        if (fold) return registerTableDice(() => toggle(false))
    }, [fold])
    useLayoutEffect(() => {
        open(null)
    }, [d.draft, fold, history])
    const parts = d.draft.parts
    const status = (d.pending || d.error) && (
        <div role="status" className="px-2 text-xs text-amber-200">
            {d.error || "Aguardando confirmação da rolagem…"}
            {d.pending && d.error && (
                <Button size="sm" onClick={d.retry}>
                    Tentar novamente
                </Button>
            )}
        </div>
    )
    return (
        // `--dice-bottom` deixa livre o canto dos botões flutuantes: coluna no celular, linha nas demais telas.
        <div className="contents [--dice-bottom:8.5rem] sm:[--dice-bottom:4rem]">
            <div
                className="absolute right-2 w-[31rem] max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_0.5rem)]"
                style={{
                    top: active ? `min(60%, calc(100% - var(--dice-bottom) - ${height + 100}px))` : 12,
                    bottom: `calc(var(--dice-bottom) + ${height + 10}px)`,
                    visibility: editor !== null || history ? "hidden" : "visible",
                }}
            >
                <AnimatePresence>{!fold && !!d.terms.length && <TableDiceStandby d={d} />}</AnimatePresence>
            </div>
            <div className="pointer-events-none absolute bottom-[var(--dice-bottom)] left-[var(--toolbar-space,4rem)] right-2 z-10 flex max-h-[50%] justify-end text-white">
                <div ref={ref} className="relative flex w-[31rem] max-w-full min-w-0 flex-col items-end">
                    {editor !== null && (
                        <TableDiceModifierEditor
                            key={editor}
                            part={parts[editor]}
                            close={() => open(null)}
                            save={(p) => {
                                d.edit({ ...d.draft, parts: editor < 0 ? [...parts, p] : parts.map((old, i) => (i === editor ? p : old)) })
                                open(null)
                            }}
                        />
                    )}
                    <AnimatePresence initial={false} mode="popLayout">
                        {!fold && (
                            <motion.div
                                key="bar"
                                initial={{ opacity: 0, scale: 0.4 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.4 }}
                                transition={{ duration: 0.2, ease: "easeOut" }}
                                style={{ transformOrigin: "bottom right" }}
                                className="flex min-h-0 w-full flex-col"
                            >
                                <motion.div
                                    layout="size"
                                    transition={{ duration: 0.2 }}
                                    className={panel}
                                    onKeyDown={(e) => {
                                        if (e.key === "Escape") open(null)
                                    }}
                                >
                                    {!!d.terms.length && <TableDiceComposition d={d} open={open} editing={editor !== null} />}
                                    <div className="flex items-center gap-1 pt-1">
                                        <TableDicePicker d={d} />
                                        <div className="flex flex-col border-l border-white/20 pl-1 sm:flex-row">
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                aria-label="Histórico de dados"
                                                title="Histórico de dados"
                                                aria-expanded={history}
                                                onClick={toggleHistory}
                                            >
                                                <History />
                                            </Button>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                aria-label="Recolher dados"
                                                title="Recolher dados"
                                                onClick={() => toggle(true)}
                                            >
                                                <ChevronDown />
                                            </Button>
                                        </div>
                                    </div>
                                    {d.draft.dice.length === 20 && <small>Limite de 20 dados.</small>}
                                    {status}
                                </motion.div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                    {/* No celular, sobe para não cobrir o botão de dados, que volta ao topo da coluna. */}
                    {fold && status && <div className={`${panel} max-sm:mb-16`}>{status}</div>}
                </div>
            </div>
        </div>
    )
}
