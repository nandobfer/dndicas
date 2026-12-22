"use client"
import { createContext, useContext } from "react"
import { Dices } from "lucide-react"
import type { Choice } from "@/features/campaigns/combat/schema"
export const SheetRollContext = createContext<((choice: Choice) => void) | null>(null)
/** Destino da rolagem no fim do rótulo ("Rolar Percepção em segredo"). Vazio na pública. */
export const SheetRollSuffix = createContext<(choice: Choice) => string>(() => "")
export function SheetRoll({ label, ...choice }: Choice & { label: string }) {
    const launch = useContext(SheetRollContext)
    const title = `Rolar ${label}${useContext(SheetRollSuffix)(choice)}`
    return launch ? (
        <button
            type="button"
            aria-label={title}
            title={title}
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
