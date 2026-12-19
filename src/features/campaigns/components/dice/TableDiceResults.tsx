import { motion } from "framer-motion"
import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import { diceFormula } from "@/features/dice-roller/dice-breakdown"
import type { Entry } from "../../dice/schema"
import { authorStyle } from "./author-style"

export function TableDiceResults({ rows, error, rolling }: { rows: Entry[]; error: string; rolling: string[] }) {
    return (
        <div
            aria-live="polite"
            className={`pointer-events-none absolute inset-x-14 top-1 z-10 flex flex-wrap justify-center gap-1 overflow-y-auto overscroll-contain text-white ${error ? "max-h-[36%]" : "max-h-[18%]"}`}
        >
            {error && <p className="order-last rounded-xl bg-black/80 p-2 text-xs">{error}</p>}
            {rows.map(({ author, result: r, label }) => (
                <motion.div
                    key={r.rollId}
                    data-launch={r.rollId}
                    style={{ pointerEvents: rows.length > 1 ? "auto" : undefined }}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18 }}
                    className={`flex max-w-full items-center gap-2 rounded-2xl border border-white/20 bg-slate-950/80 px-2 py-1 text-sm shadow-xl backdrop-blur-lg ${rolling.includes(r.rollId) ? "" : "motion-safe:animate-out motion-safe:fade-out motion-safe:duration-200 motion-safe:[animation-delay:4.8s]"}`}
                >
                    <strong className="truncate rounded-lg px-2 py-1" style={authorStyle(author.primaryColor)}>
                        {label && `${label} · `}
                        {author.name}
                    </strong>
                    <span className="truncate" title={diceFormula(r)}>
                        {diceFormula(r)}
                    </span>
                    {rolling.includes(r.rollId) ? (
                        <span className="text-xs motion-safe:animate-pulse">Rolando…</span>
                    ) : (
                        <>
                            {r.selectedD20?.discarded !== undefined && (
                                <span className="text-xs">
                                    {r.selectedD20.kept} <s className="text-slate-400">{r.selectedD20.discarded}</s>
                                </span>
                            )}
                            <span className="pointer-events-auto shrink-0 px-1">
                                <DiceResultTooltip roll={r}>
                                    <motion.b
                                        initial={{ scale: 0.8 }}
                                        animate={{ scale: 1 }}
                                        className="inline-block text-2xl tabular-nums"
                                    >
                                        {r.total}
                                    </motion.b>
                                </DiceResultTooltip>
                            </span>
                        </>
                    )}
                </motion.div>
            ))}
        </div>
    )
}
