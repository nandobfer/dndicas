import { buildDiceBreakdown, signedNumber } from "@/features/dice-roller/dice-breakdown"
import { DiceResultTooltip } from "@/features/dice-roller/components/dice-result-tooltip"
import type { Entry } from "../../dice/schema"
import { authorStyle } from "./author-style"
import { SecrecyBadge } from "./RollDestination"

export function TableDiceHistoryCard({ entry, rolling, secrecy }: { entry: Entry; rolling: boolean; secrecy?: string }) {
    const { result, author, sessionId } = entry,
        b = buildDiceBreakdown(result)
    return (
        <article data-roll={result.rollId} className="space-y-1.5 rounded-xl border border-white/10 bg-white/5 p-2.5 text-sm break-words">
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                    <strong className="inline-block max-w-full rounded-lg px-2 py-0.5 text-xs" style={authorStyle(author.primaryColor)}>
                        {entry.label && `${entry.label} · `}
                        {author.name}
                    </strong>
                    <p className="font-mono text-xs">{b.formula}</p>
                </div>
                {rolling ? (
                    <span className="shrink-0 text-xs text-muted-foreground">Rolando…</span>
                ) : (
                    <DiceResultTooltip roll={result} side="left">
                        <b className="text-2xl leading-none tabular-nums">{result.total}</b>
                    </DiceResultTooltip>
                )}
            </div>
            <SecrecyBadge entry={entry} label={secrecy} />
            {!rolling && (
                <>
                    {b.d20Pair ? (
                        <p className="text-xs">
                            {b.d20Pair.kept} mantido · <s>{b.d20Pair.discarded}</s> descartado
                        </p>
                    ) : (
                        b.terms.map((t) => (
                            <p key={t.dice} className="text-xs">
                                {t.label}: {t.values.map((v) => v.value).join(", ")}
                            </p>
                        ))
                    )}
                    {!!b.lines.length && (
                        <div className="flex flex-wrap gap-1">
                            {b.lines.map((p, i) => (
                                <span key={i} className="rounded-lg bg-white/10 px-2 py-0.5 text-xs">
                                    {p.label} {signedNumber(p.value)}
                                </span>
                            ))}
                        </div>
                    )}
                </>
            )}
            <p className="text-xs text-muted-foreground">
                {new Date(result.createdAt).toLocaleString("pt-BR")} · {b.modeLabel}
                {sessionId && ` · Sessão ${sessionId}`}
            </p>
        </article>
    )
}
