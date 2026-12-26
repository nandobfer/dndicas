"use client"

import type { ReactNode } from "react"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"
import type { PrepareImages } from "../../../cast/constants"
import type { CastMemberDto } from "../../../cast/dto"
import type { CastUpdateInput } from "../../../cast/schema"
import type { Campaign } from "../../../types"

export interface PartProps {
    campaign: Campaign
    member: CastMemberDto
    editable: boolean
    busy: boolean
    save: (input: CastUpdateInput) => Promise<unknown>
    /** `fix`: pede outra tentativa de acertar as contas da ficha. */
    onPrepare: (images: PrepareImages, fix?: true) => void
}

export function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
    return (
        <section aria-label={title} className="space-y-2">
            <h3 className="text-sm font-medium text-white">{title}</h3>
            {hint && <p className="text-xs text-white/60">{hint}</p>}
            {children}
        </section>
    )
}
export function Choice({ checked, disabled, title, detail, onChoose }: { checked: boolean; disabled: boolean; title: string; detail?: string; onChoose: () => void }) {
    return (
        <button type="button" role="radio" aria-checked={checked} disabled={disabled} onClick={() => !checked && onChoose()} className={cn("flex min-h-11 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-60 motion-reduce:transition-none", checked ? "border-primary/60 bg-primary/15" : "border-white/10 hover:border-white/30")}>
            <span className={cn("grid size-4 shrink-0 place-items-center rounded-full border", checked ? "border-primary bg-primary text-primary-foreground" : "border-white/40")}>{checked && <Check className="size-3" aria-hidden />}</span>
            <span className="min-w-0">
                <span className="block break-words text-sm text-white">{title}</span>
                {detail && <span className="block break-words text-xs text-white/55">{detail}</span>}
            </span>
        </button>
    )
}
