import { CircleCheck, CircleDashed } from "lucide-react"
import { cn } from "@/core/utils"

/** Pronto ou não, sempre com ícone e texto: a cor sozinha não diz nada. */
export function ReadinessBadge({ ready }: { ready: boolean }) {
    const Icon = ready ? CircleCheck : CircleDashed
    return (
        <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", ready ? "bg-emerald-500/15 text-emerald-300" : "bg-white/10 text-white/70")}>
            <Icon className="size-3.5 shrink-0" aria-hidden />
            {ready ? "Pronto" : "Ainda não está pronto"}
        </span>
    )
}
