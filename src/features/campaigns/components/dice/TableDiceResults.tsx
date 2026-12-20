import type { Entry } from "../../dice/schema"
import { TableDiceResultCard } from "./TableDiceResultCard"

type Props = { rows: Entry[]; error: string; rolling: string[]; reduced: boolean }

export function TableDiceResults({ rows, error, rolling, reduced }: Props) {
    return (
        <div
            aria-live="polite"
            className={`pointer-events-none absolute inset-x-14 top-0 z-10 flex max-h-[max(8rem,36%)] flex-wrap items-start justify-center gap-2 py-2 text-white ${rows.length > 1 ? "overflow-y-auto overscroll-contain" : ""}`}
        >
            {error && <p className="order-last rounded-xl bg-black/80 p-2 text-xs">{error}</p>}
            {rows.map((entry) => (
                <TableDiceResultCard
                    key={entry.result.rollId}
                    entry={entry}
                    rolling={rolling.includes(entry.result.rollId)}
                    reduced={reduced}
                    multiple={rows.length > 1}
                />
            ))}
        </div>
    )
}
