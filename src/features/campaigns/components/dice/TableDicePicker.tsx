import { motion } from "framer-motion"
import { DICE_TYPES } from "@/features/dice-roller/types"
import { DiceEngineThumbnail } from "@/features/dice-roller/components/dice-engine-thumbnail"
import { randomId } from "@/lib/random-id"
import { MAX_DICE } from "../../dice/composition"
import type { TableDice } from "../../hooks/useCampaignDice"
import { resolveDiceAppearance } from "@/features/dice-roller/visual/dice-appearance"

/** Os sete dados sempre à vista: numa fila quando cabem, em duas quando a barra é estreita. */
export function TableDicePicker({ d }: { d: TableDice }) {
    const full = d.draft.dice.length >= MAX_DICE && !d.submitting
    return (
        <div className="@container min-w-0 flex-1 p-1">
            <div role="group" aria-label="Escolher dados" className="grid grid-cols-4 gap-1 @[21rem]:grid-cols-7">
                {DICE_TYPES.map((die) => {
                    const count = d.terms.find((t) => t.dice === die)?.quantity
                    return (
                        <button
                            key={die}
                            type="button"
                            aria-label={`Adicionar ${die}`}
                            title={full ? "Limite de 20 dados" : `Adicionar ${die}`}
                            disabled={full}
                            className="group relative flex min-h-9 min-w-0 items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1 text-xs font-medium outline-none transition-colors hover:border-white/25 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 @[21rem]:flex-col @[21rem]:gap-0"
                            style={count ? { backgroundColor: d.color + "28", borderColor: d.color } : undefined}
                            onClick={() => d.changeDice([...d.draft.dice, { id: randomId(), die }])}
                        >
                            <span className="size-7 shrink-0 motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 @[21rem]:size-9 @[25rem]:size-11">
                                <DiceEngineThumbnail die={die} color={d.color} />
                            </span>
                            {die}
                            {count && (
                                <motion.span
                                    key={count}
                                    initial={{ scale: 0.7 }}
                                    animate={{ scale: 1 }}
                                    className="absolute -right-1 -top-1 min-w-4 rounded-full px-1 text-center text-[11px] font-bold ring-1 ring-slate-950"
                                    style={{ backgroundColor: d.color, color: resolveDiceAppearance(d.color).foreground }}
                                >
                                    {count}
                                </motion.span>
                            )}
                        </button>
                    )
                })}
            </div>
        </div>
    )
}
