"use client"

import { Loader2 } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { JournalSearchGroups } from "./JournalSearchGroups"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { useCampaignJournalSearch } from "../../hooks/useCampaignJournal"
import { CampaignJournalTargetLink } from "./journal-navigation"

/** Busca do diário (sem acento e sem caixa): entradas, notas e a situação atual — só o que o leitor vê. */
export function JournalSearch({ campaignId, color, term, onTermChange, onNavigate }: { campaignId: string; color: string; term: string; onTermChange: (term: string) => void; onNavigate: () => void }) {
    const search = useCampaignJournalSearch(campaignId, term)
    const data = search.isError ? undefined : search.data
    const empty = data && data.entries.items.length === 0 && data.notes.items.length === 0 && !data.state
    return (
        <div className="space-y-3">
            <div className="relative">
                <Input value={term} onChange={(event) => onTermChange(event.target.value)} placeholder="Busque por nome, local, missão, anotação…" aria-label="Buscar no diário" maxLength={JOURNAL_LIMITS.queryMax} data-testid="journal-search-input" />
                {(search.pending || search.isFetching) && search.ready && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-white/50" aria-hidden />}
            </div>
            {term.trim().length > 0 && term.trim().length < JOURNAL_LIMITS.queryMin && <p className="text-xs text-white/50">Digite ao menos {JOURNAL_LIMITS.queryMin} caracteres para buscar.</p>}
            {search.isError && search.ready && (
                <p className="text-xs text-destructive" role="alert">
                    {apiErrorMessage(search.error, "Não foi possível buscar agora.")}
                </p>
            )}
            {empty && !search.pending && (
                <p className="text-xs text-white/60" data-testid="journal-search-empty">
                    Nada encontrado para “{data.query}”.
                </p>
            )}
            {data && !search.pending && (
                <JournalSearchGroups data={data} color={color} link={(target, props) => <CampaignJournalTargetLink campaignId={campaignId} target={target} onClick={onNavigate} {...props} />} />
            )}
        </div>
    )
}
