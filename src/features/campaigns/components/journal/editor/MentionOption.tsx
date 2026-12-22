"use client"

import { RefreshCw } from "lucide-react"
import { entityIcons } from "@/features/rules/components/entity-icons"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { KIND_ICONS, KIND_TONES } from "../../../journal/entity-visuals"
import type { MentionChoice } from "./mention-choices"

export const OPTION = "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11"

/** Linha de resultado: retrato ou ícone, nome, tipo e o que distingue homônimos. */
export function MentionOption({ choice }: { choice: MentionChoice }) {
    const { mention } = choice
    const Icon = mention ? KIND_ICONS[mention.kind] : (entityIcons[choice.type ?? ""] ?? entityIcons.Regra!)
    const image = mention ? mention.portraitUrl : choice.image
    return (
        <>
            {image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="" className="size-8 shrink-0 rounded-md object-cover" />
            ) : (
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-md border border-white/10 bg-white/5 text-white/70", mention && KIND_TONES[mention.kind])}>
                    <Icon className="size-4" aria-hidden />
                </span>
            )}
            <span className="min-w-0 flex-1">
                <span className="block break-words font-medium text-white">{choice.label}</span>
                <span className="block break-words text-[11px] text-white/60">{[mention ? JOURNAL_ENTRY_KIND_LABELS[mention.kind] : choice.type, choice.hint].filter(Boolean).join(" · ")}</span>
            </span>
        </>
    )
}

export function SearchFailure({ children, onRetry }: { children: string; onRetry: () => void }) {
    return (
        <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-destructive" role="alert">
            <span className="min-w-0 flex-1">{children}</span>
            <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-white/80 hover:bg-white/10" onMouseDown={(event) => event.preventDefault()} onClick={onRetry}>
                <RefreshCw className="size-3" aria-hidden /> Tentar de novo
            </button>
        </p>
    )
}
