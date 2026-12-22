import { cn } from "@/core/utils"
import type { CalcPart } from "@/features/character-sheets/utils/dnd-calculations"

/** Cores das partes do modificador, as mesmas do `CalcTooltip` da ficha. */
export const CHECK_PART_CLASSES: Record<CalcPart["color"], string> = {
    strength: "bg-amber-500/20 text-amber-300 border border-amber-500/30",
    dexterity: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30",
    constitution: "bg-red-500/20 text-red-300 border border-red-500/30",
    intelligence: "bg-blue-500/20 text-blue-300 border border-blue-500/30",
    wisdom: "bg-slate-400/20 text-slate-300 border border-slate-400/30",
    charisma: "bg-purple-500/20 text-purple-300 border border-purple-500/30",
    prof: "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30",
    bonus: "bg-green-500/20 text-green-300 border border-green-500/30",
    base: "bg-white/10 text-white/60 border border-white/20",
    manual: "bg-orange-500/20 text-orange-300 border border-orange-500/30",
}

/** Partes do modificador de um teste, uma por chip. */
export function CheckModifierChips({ parts }: { parts: readonly CalcPart[] }) {
    return parts.map((part, index) => (
        <span key={`${part.label}-${index}`} className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", CHECK_PART_CLASSES[part.color])}>
            {part.label} {part.value}
        </span>
    ))
}
