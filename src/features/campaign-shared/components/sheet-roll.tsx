"use client"
import { useContext } from "react"
import { Dices } from "lucide-react"
import type { Choice } from "@/features/campaigns/combat/schema"
import { SheetRollContext, SheetRollSet, SheetRollSuffix } from "./sheet-roll-context"
import { ROLL_BUTTON, RollSet } from "./sheet-roll-set"

export { SheetRollContext, SheetRollSet, SheetRollSuffix }
export function SheetRoll({ label, ...choice }: Choice & { label: string }) {
    const launch = useContext(SheetRollContext),
        set = useContext(SheetRollSet)
    const action = `${label}${useContext(SheetRollSuffix)(choice)}`,
        title = `Rolar ${action}`
    if (!launch) return null
    // Dano não tem vantagem nem desvantagem.
    if (set && choice.roll !== "damage") return <RollSet action={action} waiting={set.waiting} roll={(mode) => launch(choice, mode)} />
    return (
        <button
            type="button"
            aria-label={title}
            title={title}
            aria-disabled={set?.waiting || undefined}
            className={ROLL_BUTTON}
            onClick={(e) => {
                e.stopPropagation()
                if (!set?.waiting) launch(choice)
            }}
        >
            <Dices size={16} />
        </button>
    )
}
