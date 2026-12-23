"use client"

import { cn } from "@/lib/utils"
import { ATLAS_COLORS } from "../../atlas/constants"

const NAMES = ["Âmbar", "Azul", "Verde", "Rosa", "Violeta", "Vermelho", "Ciano", "Branco"]

export function ColorField({ value, onChange, disabled }: { value: string; onChange: (color: string) => void; disabled?: boolean }) {
    return (
        <div role="radiogroup" aria-label="Cor" className="flex flex-wrap gap-1">
            {ATLAS_COLORS.map((color, i) => (
                <button key={color} type="button" role="radio" aria-checked={value === color} aria-label={NAMES[i]} disabled={disabled} onClick={() => onChange(color)} className={cn("grid size-7 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:size-9", value === color && "ring-2 ring-white")}>
                    <span style={{ backgroundColor: color }} className="size-4 rounded-full" />
                </button>
            ))}
        </div>
    )
}
