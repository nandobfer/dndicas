import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import type { CheckTargetView } from "../../checks/schema"

/** Total e desfecho de um alvo. O desfecho só existe para quem pode ver a dificuldade. */
export function CheckOutcome({ target, rolling }: { target: CheckTargetView; rolling: boolean }) {
    const { result, success } = target
    if (!result) return null
    if (rolling) return <span className="text-xs motion-safe:animate-pulse">Rolando…</span>
    return (
        <span className="flex items-center gap-2">
            <DiceResultTooltip roll={result.result}>
                <b className="text-xl tabular-nums">{result.result.total}</b>
            </DiceResultTooltip>
            {success !== undefined && (
                <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${success ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200" : "border-red-400/50 bg-red-500/20 text-red-200"}`}
                >
                    {success ? "Sucesso" : "Falha"}
                </span>
            )}
        </span>
    )
}
