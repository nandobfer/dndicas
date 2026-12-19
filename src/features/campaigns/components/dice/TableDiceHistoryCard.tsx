import { buildDiceBreakdown, signedNumber } from "@/features/dice-roller/dice-breakdown"
import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import type { Entry } from "../../dice/schema"
import { authorStyle } from "./author-style"

export function TableDiceHistoryCard({ entry, rolling }: { entry: Entry; rolling: boolean }) {
    const { result, author, sessionId } = entry,
        b = buildDiceBreakdown(result)
    return (
        <article data-roll={result.rollId} className="space-y-1 rounded-xl border border-white/10 bg-white/5 p-3 text-sm break-words">
            <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1" style={authorStyle(author.primaryColor)}>
                <strong className="min-w-0">
                    {entry.label&&`${entry.label} · `}{author.name} · {b.formula}
                </strong>
                {rolling ? (
                    "Rolando…"
                ) : (
                    <DiceResultTooltip roll={result} side="left">
                        <b className="text-xl">{result.total}</b>
                    </DiceResultTooltip>
                )}
            </div>
            <p className="text-xs text-slate-300">
                {new Date(result.createdAt).toLocaleString("pt-BR")} · {b.modeLabel}
                {sessionId && ` · Sessão ${sessionId}`}
            </p>
            {!rolling && (
                <>
                    {b.d20Pair ? (
                        <p>
                            {b.d20Pair.kept} mantido · <s>{b.d20Pair.discarded}</s> descartado
                        </p>
                    ) : (
                        b.terms.map((t) => (
                            <p key={t.dice}>
                                {t.label}: {t.values.map((v) => v.value).join(", ")}
                            </p>
                        ))
                    )}
                    <p>{b.lines.map((p) => `${p.label} ${signedNumber(p.value)}`).join(" · ")}</p>
                </>
            )}
        </article>
    )
}
