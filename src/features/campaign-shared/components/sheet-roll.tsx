"use client"
import { createContext, useContext } from "react"
import { Dices } from "lucide-react"
import type { Choice } from "@/features/campaigns/combat/schema"
export const SheetRollContext = createContext<((choice: Choice) => void) | null>(null)
export function SheetRoll({ label, ...choice }: Choice & { label: string }) {
    const launch = useContext(SheetRollContext)
    return launch ? (
        <button
            type="button"
            aria-label={`Rolar ${label}`}
            title={`Rolar ${label}`}
            className="inline-flex items-center gap-1 rounded-md p-1 text-primary hover:bg-primary/20"
            onClick={(e) => {
                e.stopPropagation()
                launch(choice)
            }}
        >
            <Dices size={16} />
        </button>
    ) : null
}
