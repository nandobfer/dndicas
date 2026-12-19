import { useState, useLayoutEffect, useRef } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ChevronDown, Dices, History } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { TableDice } from "../../hooks/useCampaignDice"
import { TableDicePicker } from "./TableDicePicker"
import { TableDiceComposition } from "./TableDiceComposition"
import { TableDiceModifierEditor } from "./TableDiceModifierEditor"
import { TableDiceHistory } from "./TableDiceHistory"
import { TableDiceStandby } from "./TableDiceStandby"

export function TableDiceBar({ d, active }: { d: TableDice; active: boolean }) {
    const [fold, toggle] = useState(false),
        [history, show] = useState(false),
        [editor, open] = useState<number | null>(null)
    const ref = useRef<HTMLDivElement>(null),
        [height, measure] = useState(0)
    useLayoutEffect(() => {
        const bar = ref.current!
        const viewport = bar.parentElement?.offsetParent
        const resize = () => {
            measure(bar.offsetHeight)
            const space = (viewport?.clientHeight || window.innerHeight) - bar.offsetHeight - 48
            bar.style.setProperty("--editor-space", `${Math.max(100, space)}px`)
        }
        const observer = new ResizeObserver(resize)
        observer.observe(bar)
        if (viewport) observer.observe(viewport)
        resize()
        return () => observer.disconnect()
    }, [])
    useLayoutEffect(() => {
        open(null)
    }, [d.draft, fold, history])
    const parts = d.draft.parts
    return (
        <>
            <div
                className="absolute left-16 right-3 sm:right-16"
                style={{
                    top: active ? `min(60%, calc(100% - ${height + 132}px))` : 12,
                    bottom: height + 42,
                    visibility: editor !== null || history ? "hidden" : "visible",
                }}
            >
                <AnimatePresence>{!fold && !!d.terms.length && <TableDiceStandby d={d} />}</AnimatePresence>
            </div>
            <div className="absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] z-10 flex max-h-[50%] justify-center pl-14 pr-2 text-white sm:px-16">
                <div ref={ref} className="relative flex w-[31rem] max-w-full min-w-0 flex-col" style={fold ? { width: "auto" } : undefined}>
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
                    <motion.div
                        layout="size"
                        transition={{ duration: 0.2 }}
                        className="pointer-events-auto max-w-full overflow-y-auto overscroll-contain rounded-2xl border border-white/20 bg-slate-950/75 p-1.5 shadow-xl backdrop-blur-xl"
                        onKeyDown={(e) => {
                            if (e.key === "Escape") open(null)
                        }}
                    >
                        {fold ? (
                            <Button size="sm" onClick={() => toggle(false)}>
                                <Dices />
                                Dados
                            </Button>
                        ) : (
                            <>
                                {!!d.terms.length && <TableDiceComposition d={d} open={open} editing={editor !== null} />}
                                <div className="flex items-center gap-1 pt-1">
                                    <TableDicePicker d={d} />
                                    <div className="flex flex-col border-l border-white/20 pl-1 sm:flex-row">
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            aria-label="Histórico de dados"
                                            title="Histórico de dados"
                                            onClick={() => show(!history)}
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
                            </>
                        )}
                        {(d.pending || d.error) && (
                            <div role="status" className="px-2 text-xs text-amber-200">
                                {d.error || "Aguardando confirmação da rolagem…"}
                                {d.pending && d.error && (
                                    <Button size="sm" onClick={d.retry}>
                                        Tentar novamente
                                    </Button>
                                )}
                            </div>
                        )}
                    </motion.div>
                </div>
            </div>
            <AnimatePresence>{history && <TableDiceHistory d={d} close={() => show(false)} />}</AnimatePresence>
        </>
    )
}
