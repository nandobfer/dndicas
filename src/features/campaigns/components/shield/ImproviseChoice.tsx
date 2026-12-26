import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Uma opção do menu de improviso, com a cor primária na escolhida. */
export function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-pressed={on}
            onClick={onClick}
            className={cn("min-h-8 rounded-full border border-white/15 px-3 text-xs text-white/80 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none pointer-coarse:min-h-11", on && "border-primary bg-primary font-semibold text-primary-foreground hover:bg-primary")}
        >
            {children}
        </button>
    )
}
