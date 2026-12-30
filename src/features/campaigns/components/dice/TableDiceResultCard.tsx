import { motion } from "framer-motion"
import { CRITICAL_STAGE_CONFIG, CriticalHighlight, criticalBoxShadow } from "@/features/dice-roller/components/critical-highlight"
import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import { diceFormula } from "@/features/dice-roller/dice-breakdown"
import { resultPresentation } from "../../dice/result-presentation"
import type { Roll } from "../../dice/schema"
import type { DiceLevel } from "../../engine/dice-effects"
import { authorStyle } from "./author-style"
import { SecrecyBadge } from "./RollDestination"

type Props = { entry: Roll; rolling: boolean; reduced: boolean; level?: DiceLevel; secrecy?: string }

export function TableDiceResultCard({ entry, rolling, reduced: still, level = "full", secrecy }: Props) {
    const reduced = still || level === "numeric",
        // O brilho do crítico anima sem fim, e o desfoque refaz a área do cartão a cada quadro do mapa.
        rich = !reduced && level === "full"
    const { author, label, result } = entry
    const { critical, modeColor, modeLabel, pair } = resultPresentation(result, rolling)
    const badge = critical && CRITICAL_STAGE_CONFIG[critical]
    const color = badge?.color ?? modeColor
    const formula = diceFormula(result)
    const name = label ? `${label} · ${author.name}` : author.name
    return (
        <motion.div
            data-launch={result.rollId}
            data-critical-state={critical ?? "none"}
            data-border-color={color ?? undefined}
            initial={reduced ? false : { opacity: 0, y: -6, borderColor: "#ffffff33", boxShadow: "none" }}
            animate={{
                opacity: 1,
                y: 0,
                borderColor: color ? `${color}80` : "#ffffff33",
                boxShadow: color ? (badge ? criticalBoxShadow(color) : `inset 0 0 32px ${color}16, 0 0 42px ${color}12`) : "0 4px 12px #0003",
            }}
            transition={reduced ? { duration: 0 } : { duration: 0.18, borderColor: { duration: 0.5 }, boxShadow: { duration: 0.5 } }}
            className={`pointer-events-none relative isolate max-w-full overflow-hidden rounded-2xl border border-white/20 bg-slate-950/90 text-sm shadow-xl ${rich ? "backdrop-blur-lg" : ""} ${rolling || reduced ? "" : "animate-out fade-out duration-200 [animation-delay:4.8s]"}`}
        >
            {critical && rich && (
                <div className="pointer-events-none absolute -inset-2">
                    <CriticalHighlight state={critical} rounded={{ inner: "rounded-2xl", border: "rounded-xl" }} />
                </div>
            )}
            <div className="relative flex items-center gap-2 px-3 py-2">
                <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center gap-2">
                        <strong title={name} className="truncate rounded-lg px-2 py-0.5" style={authorStyle(author.primaryColor)}>
                            {name}
                        </strong>
                        <span className="truncate" title={formula}>
                            {formula}
                        </span>
                    </div>
                    {secrecy && (
                        <div>
                            <SecrecyBadge entry={entry} label={secrecy} />
                        </div>
                    )}
                    {(badge || modeLabel) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-bold">
                            {badge && (
                                <span
                                    className={`rounded-full border px-2 py-0.5 text-[11px] font-black uppercase tracking-wider ${badge.badgeClassName}`}
                                >
                                    {badge.label}
                                </span>
                            )}
                            {modeLabel && (
                                <span className={badge ? "text-white" : result.mode === "advantage" ? "text-emerald-300" : "text-red-300"}>
                                    {modeLabel}
                                </span>
                            )}
                            {pair && (
                                <span className="space-x-1 tabular-nums">
                                    <span>
                                        <span className="sr-only">Mantido </span>
                                        {pair.kept}
                                    </span>
                                    <s className="text-slate-300">
                                        <span className="sr-only">Descartado </span>
                                        {pair.discarded}
                                    </s>
                                </span>
                            )}
                        </div>
                    )}
                </div>
                {rolling ? (
                    <span className="shrink-0 text-xs motion-safe:animate-pulse">Rolando…</span>
                ) : (
                    <span className="pointer-events-auto shrink-0">
                        <DiceResultTooltip roll={result}>
                            <motion.b
                                initial={reduced ? false : { scale: 0.8 }}
                                animate={{ scale: 1 }}
                                className="inline-block text-2xl tabular-nums"
                            >
                                {result.total}
                            </motion.b>
                        </DiceResultTooltip>
                    </span>
                )}
            </div>
        </motion.div>
    )
}
