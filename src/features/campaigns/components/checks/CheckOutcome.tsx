import { motion } from "framer-motion"
import { Check, Loader2, X } from "lucide-react"
import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import type { CheckTargetView } from "../../checks/schema"

/** Total e desfecho de um alvo. O desfecho só existe para quem pode ver a dificuldade. */
export function CheckOutcome({ target, rolling }: { target: CheckTargetView; rolling: boolean }) {
    const { result, success } = target
    if (!result) return null
    if (rolling)
        return (
            <span className="flex items-center gap-1.5 text-xs">
                <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden /> Rolando…
            </span>
        )
    const Icon = success ? Check : X
    return (
        <motion.span
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.18 }}
            className="flex items-center gap-2"
        >
            {success !== undefined && (
                <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${success ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200" : "border-red-400/50 bg-red-500/20 text-red-200"}`}
                >
                    <Icon className="size-3" aria-hidden />
                    {success ? "Sucesso" : "Falha"}
                </span>
            )}
            <DiceResultTooltip roll={result.result}>
                <b className="text-xl tabular-nums">{result.result.total}</b>
            </DiceResultTooltip>
        </motion.span>
    )
}
