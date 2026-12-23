"use client"

import { useState } from "react"
import { Loader2, X } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import { useCampaignJournalSearch } from "../../hooks/useCampaignJournal"

export interface PickedEntry {
    id: string
    kind: JournalEntryKind
    title: string
}

/** Escolhe uma entrada do diário pela busca (só o que o leitor vê: o mestre também acha as que são só dele). */
export function EntryPicker({ campaignId, value, onChange, exclude = [], kinds, placeholder = "Busque a entrada pelo nome…" }: { campaignId: string; value: PickedEntry | null; onChange: (entry: PickedEntry | null) => void; exclude?: string[]; /** Só estes tipos; ausente: todos. */ kinds?: readonly JournalEntryKind[]; placeholder?: string }) {
    const [term, setTerm] = useState("")
    const search = useCampaignJournalSearch(campaignId, term)
    const hits = (search.data?.entries.items ?? []).filter((hit) => !exclude.includes(hit.id) && (!kinds || kinds.includes(hit.kind)))
    if (value) {
        return (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/15 px-2 py-0.5 text-xs text-white/80" data-testid="journal-entry-picked">
                {value.title} <span className="text-white/50">({JOURNAL_ENTRY_KIND_LABELS[value.kind]})</span>
                <button type="button" className="rounded-full p-0.5 hover:bg-white/10" onClick={() => onChange(null)} aria-label={`Remover ${value.title}`}>
                    <X className="h-3 w-3" aria-hidden />
                </button>
            </span>
        )
    }
    return (
        <div className="space-y-1">
            <div className="relative">
                <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder={placeholder} maxLength={JOURNAL_LIMITS.queryMax} aria-label={placeholder} />
                {search.ready && (search.pending || search.isFetching) && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-white/50" aria-hidden />}
            </div>
            {search.ready && !search.pending && search.data && (
                <ul className="max-h-40 overflow-auto rounded-lg border border-white/10" role="listbox" aria-label="Entradas encontradas">
                    {hits.length === 0 && <li className="px-3 py-2 text-xs text-white/50">Nenhuma entrada encontrada.</li>}
                    {hits.map((hit) => (
                        <li key={hit.id}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={false}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-white/[0.06]"
                                onClick={() => {
                                    onChange({ id: hit.id, kind: hit.kind, title: hit.title })
                                    setTerm("")
                                }}
                            >
                                {hit.title}
                                <span className="text-[11px] text-white/50">
                                    {JOURNAL_ENTRY_KIND_LABELS[hit.kind]}
                                    {hit.masterOnly ? " · só mestre" : ""}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
