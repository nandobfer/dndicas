"use client"

import type { ReactNode } from "react"
import { BookMarked } from "lucide-react"
import { JournalItemCard } from "./JournalLists"

/** Card de um capítulo do diário: título com o ícone, marcador à direita (turno, sessão) e o resumo. */
export function ChapterCard({ anchor, testId, highlighted = false, color, title, marker, actions, children }: { anchor: string; testId: string; highlighted?: boolean; color: string; title: string; marker?: ReactNode; actions?: ReactNode; children: ReactNode }) {
    return (
        <JournalItemCard anchor={anchor} highlighted={highlighted} color={color} testId={testId}>
            <header className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                    <BookMarked className="h-4 w-4" style={{ color }} aria-hidden /> {title}
                </h3>
                <span className="flex items-center gap-2">
                    {marker && <span className="text-xs text-white/50">{marker}</span>}
                    {actions}
                </span>
            </header>
            {children}
        </JournalItemCard>
    )
}
