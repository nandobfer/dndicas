"use client"

import { useState, type DragEvent, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { cn } from "@/lib/utils"
import { JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import { MENTION_DRAG_TYPE, readCarried, type CarriedMention } from "../../journal/entity-visuals"
import type { JournalMentionDto } from "../../journal/types"
import { useEntitySearch } from "../../hooks/useJournalMentions"
import { fromCampaign } from "./editor/mention-choices"
import { MentionOption, OPTION, SearchFailure } from "./editor/MentionOption"

const NO_KINDS: readonly JournalEntryKind[] = []

/** Área que recebe uma menção arrastada do texto. O que ela aceita é conferido ao soltar, com aviso. */
export function MentionDrop({ onDrop, className, children }: { onDrop: (carried: CarriedMention) => void; className?: string; children: ReactNode }) {
    const [over, setOver] = useState(false)
    const carries = (event: DragEvent) => event.dataTransfer.types.includes(MENTION_DRAG_TYPE)
    return (
        <div
            className={cn("rounded-lg outline-2 outline-offset-4 outline-transparent transition-[outline-color] motion-reduce:transition-none", over && "outline-dashed outline-primary/70", className)}
            onDragOver={(event) => {
                if (!carries(event)) return
                event.preventDefault()
                setOver(true)
            }}
            onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
            onDrop={(event) => {
                setOver(false)
                const carried = readCarried(event.dataTransfer)
                if (!carried) return
                event.preventDefault()
                onDrop(carried)
            }}
        >
            {children}
        </div>
    )
}

/** Escolhe uma entrada da campanha por nome ou apelido, só entre os tipos que o campo aceita. */
export function MentionField({ campaignId, kinds = NO_KINDS, exclude, label, placeholder, onPick }: { campaignId: string; kinds?: readonly JournalEntryKind[]; exclude: readonly string[]; label: string; placeholder: string; onPick: (mention: JournalMentionDto) => void }) {
    const [term, setTerm] = useState("")
    const [open, setOpen] = useState(false)
    const search = useEntitySearch(campaignId, term, kinds, open)
    const choices = fromCampaign((search.data ?? []).filter((option) => !exclude.includes(option.id)))
    return (
        <div className="space-y-1" onFocus={() => setOpen(true)} onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
            <div className="relative">
                <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder={placeholder} maxLength={JOURNAL_LIMITS.queryMax} aria-label={label} />
                {open && search.pending && <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-white/50 motion-reduce:animate-none" aria-hidden />}
            </div>
            {open && search.isError && <SearchFailure onRetry={() => void search.refetch()}>A busca na campanha falhou.</SearchFailure>}
            {open && search.data && (
                <ul className="max-h-48 overflow-auto rounded-lg border border-white/10 p-1 glass-scrollbar" aria-label={`Opções: ${label}`} aria-busy={search.pending}>
                    {!choices.length && <li className="px-2 py-1.5 text-xs text-white/50">Nada encontrado para este campo.</li>}
                    {choices.map((choice) => (
                        <li key={choice.href}>
                            <button
                                type="button"
                                aria-disabled={search.stale || undefined}
                                className={cn(OPTION, "hover:bg-white/[0.07]", search.stale && "cursor-progress opacity-50")}
                                // O Safari não dá foco ao botão clicado: sem isto a lista fecharia antes do clique.
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => {
                                    // A lista ainda é a do termo anterior.
                                    if (search.stale) return
                                    onPick(choice.mention!)
                                    setTerm("")
                                    setOpen(false)
                                }}
                            >
                                <MentionOption choice={choice} />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
