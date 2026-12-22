"use client"

import type { ReactNode } from "react"
import { JournalItemCard } from "./JournalLists"

/** Grade da galeria do diário. */
export function GalleryGrid({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label={label} data-testid="journal-images">
            {children}
        </div>
    )
}

/** Item da galeria: cabeçalho (quando, origem), a imagem e um link opcional para o item ligado. */
export function GalleryItem({ anchor, testId, highlighted, color, when, origin, children }: { anchor: string; testId: string; highlighted: boolean; color: string; when: string; origin: string; children: ReactNode }) {
    return (
        <JournalItemCard anchor={anchor} highlighted={highlighted} color={color} testId={testId}>
            <header className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color }}>
                    {when}
                </span>
                <span className="text-white/60">{origin}</span>
            </header>
            {children}
        </JournalItemCard>
    )
}
