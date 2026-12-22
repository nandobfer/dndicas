import { motion } from "framer-motion"
import { Dices, Plus } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import type { DiceRollMode } from "@/features/dice-roller/types"
import { singleD20, MAX_PARTS } from "../../dice/composition"
import type { TableDice } from "../../hooks/useCampaignDice"
import { TableDiceModifiers } from "./TableDiceModifiers"
import { RollDestination } from "./RollDestination"
import { destinationColors } from "../../dice/destination"

export function TableDiceComposition({ d, open, editing }: { d: TableDice; open: (i: number) => void; editing: boolean }) {
    const sum = d.modifierParts.reduce((s, p) => s + p.value, 0)
    const formula = d.terms.map((t) => `${t.quantity}${t.dice}`).join(" + ") + (sum ? ` ${sum > 0 ? "+" : "−"} ${Math.abs(sum)}` : "")
    const full = d.modifierParts.length >= MAX_PARTS
    return (
        <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="grid min-w-0 gap-1 border-b border-white/15 pb-1.5"
        >
            {singleD20(d.terms) && (
                <GlassSelector<DiceRollMode>
                    size="sm"
                    fullWidth
                    layoutId="table-dice-mode"
                    value={d.draft.mode}
                    onChange={(v) => d.edit({ ...d.draft, mode: Array.isArray(v) ? v[0] : v })}
                    options={[
                        { value: "normal", label: "Normal" },
                        { value: "advantage", label: "Vantagem" },
                        { value: "disadvantage", label: "Desvantagem" },
                    ]}
                />
            )}
            {!!d.modifierParts.length && <TableDiceModifiers d={d} open={open} />}
            <RollDestination d={d} />
            <div className="flex flex-wrap items-center justify-center gap-1">
                <motion.strong
                    key={formula}
                    initial={{ opacity: 0.5 }}
                    animate={{ opacity: 1 }}
                    className="grow px-1 text-center font-mono text-sm"
                >
                    {formula}
                </motion.strong>
                <Button
                    disabled={full || d.submitting}
                    aria-label="Adicionar modificador"
                    onClick={() => open(-1)}
                    size="sm"
                    variant="ghost"
                    className="gap-1 bg-white/10 px-2 hover:bg-white/20 hover:text-white"
                >
                    <Plus />
                    Modificador
                </Button>
                <Button variant="ghost" size="sm" className="px-2" onClick={d.clear}>
                    Limpar
                </Button>
                <Button
                    disabled={!d.enabled || editing || !!d.destination.blocked}
                    className={`max-w-full rounded-xl px-3 font-semibold ${destinationColors[d.to.visibility].button}`}
                    onClick={d.launch}
                >
                    <Dices />
                    <span className="truncate">Jogar{d.destination.suffix}</span>
                </Button>
            </div>
            {full && <small>Você pode adicionar até 12 modificadores.</small>}
        </motion.div>
    )
}
