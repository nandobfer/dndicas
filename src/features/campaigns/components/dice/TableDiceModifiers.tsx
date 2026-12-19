import { motion } from "framer-motion"
import { X } from "lucide-react"
import { signedNumber } from "@/features/dice-roller/dice-breakdown"
import type { TableDice } from "../../hooks/useCampaignDice"

export function TableDiceModifiers({ d, open }: { d: TableDice; open: (index: number) => void }) {
    return (
        <div className="flex gap-1 overflow-x-auto pb-1">
            {d.modifierParts.map(({ label, value }, i) => (
                <motion.div
                    key={i + label + value}
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={`flex shrink-0 items-center rounded-full pl-3 text-xs ${value > 0 ? "bg-emerald-400/15 text-emerald-200" : "bg-rose-400/15 text-rose-200"}`}
                >
                    <button disabled={d.submitting} className="max-w-48 truncate disabled:opacity-50" onClick={() => open(i)}>
                        {label} {signedNumber(value)}
                    </button>
                    <button
                        aria-label={`Remover ${label}`}
                        disabled={d.submitting}
                        className="grid size-8 place-items-center"
                        onClick={() => d.edit({ ...d.draft, parts: d.draft.parts.filter((_, j) => j !== i) })}
                    >
                        <X size={14} />
                    </button>
                </motion.div>
            ))}
        </div>
    )
}
