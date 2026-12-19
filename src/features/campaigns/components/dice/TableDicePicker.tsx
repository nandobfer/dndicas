import { motion } from "framer-motion"
import { DICE_TYPES } from "@/features/dice-roller/types"
import { DiceEngineThumbnail } from "@/features/dice-roller/components/dice-engine-thumbnail"
import { randomId } from "@/lib/random-id"
import { MAX_DICE } from "../../dice/composition"
import type { TableDice } from "../../hooks/useCampaignDice"
import { resolveDiceAppearance } from "@/features/dice-roller/visual/dice-appearance"

export function TableDicePicker({ d }: { d: TableDice }) {
    const full = d.draft.dice.length >= MAX_DICE && !d.submitting
    return (
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-1">
            {DICE_TYPES.map((die) => {
                const count = d.terms.find((t) => t.dice === die)?.quantity
                return (
                    <motion.button
                        key={die}
                        aria-label={`Adicionar ${die}`}
                        title={full ? "Limite de 20 dados" : `Adicionar ${die}`}
                        disabled={full}
                        className="group relative grid min-w-7 flex-1 place-items-center rounded-xl py-1 text-xs font-medium text-slate-200 hover:bg-white/10 focus-visible:outline-offset-[-2px] sm:min-w-14"
                        style={{ backgroundColor: count ? d.color + "28" : undefined }}
                        onClick={() => d.changeDice([...d.draft.dice, { id: randomId(), die }])}
                        whileTap={{ scale: 0.88 }}
                    >
                        <span className="aspect-square w-full max-w-10 motion-safe:transition-transform motion-safe:group-hover:-translate-y-1 motion-safe:group-hover:rotate-6 sm:size-12 sm:max-w-none">
                            <DiceEngineThumbnail die={die} color={d.color} />
                        </span>
                        {die}
                        {count && (
                            <motion.span
                                key={count}
                                initial={{ scale: 0.7 }}
                                animate={{ scale: 1 }}
                                className="absolute right-0 top-0 min-w-4 rounded-full px-1 text-[11px] font-bold ring-1 ring-slate-950"
                                style={{ backgroundColor: d.color, color: resolveDiceAppearance(d.color).foreground }}
                            >
                                {count}
                            </motion.span>
                        )}
                    </motion.button>
                )
            })}
        </div>
    )
}
