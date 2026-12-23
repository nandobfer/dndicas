"use client"

import { BookOpen, Loader2, NotebookPen, Signpost } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { ResultGroup, ResultGroupList, ResultRow } from "@/features/campaign-shared/journal/SearchResults"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS, JOURNAL_STATUS_LABELS } from "../../journal/constants"
import { useCampaignJournalSearch } from "../../hooks/useCampaignJournal"
import { CampaignJournalTargetLink } from "./journal-navigation"

/** Busca do diário (sem acento e sem caixa): entradas, notas e a situação atual — só o que o leitor vê. */
export function JournalSearch({ campaignId, color, term, onTermChange, onNavigate }: { campaignId: string; color: string; term: string; onTermChange: (term: string) => void; onNavigate: () => void }) {
    const search = useCampaignJournalSearch(campaignId, term)
    const data = search.data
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
                <div className="space-y-3" data-testid="journal-search-results">
                    {data.state && (
                        <ResultGroup title="Situação atual" icon={Signpost} color={color} testId="journal-search-state">
                            <ResultRow
                                title="Situação atual"
                                excerpt={data.state.excerpt}
                                query={data.query}
                                link={(props) => (
                                    <CampaignJournalTargetLink campaignId={campaignId} target={{ tab: "capitulos" }} onClick={onNavigate} {...props}>
                                        {props.children}
                                    </CampaignJournalTargetLink>
                                )}
                            />
                        </ResultGroup>
                    )}
                    <ResultGroupList group={data.entries} title="Entradas" icon={BookOpen} color={color} testId="journal-search-entries">
                        {(hit) => (
                            <ResultRow
                                key={hit.id}
                                title={hit.title}
                                excerpt={hit.excerpt}
                                query={data.query}
                                badge={`${JOURNAL_ENTRY_KIND_LABELS[hit.kind]}${hit.status ? ` · ${JOURNAL_STATUS_LABELS[hit.status]}` : ""}${hit.masterOnly ? " · só mestre" : ""}`}
                                link={(props) => (
                                    <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: hit.id, kind: hit.kind }} onClick={onNavigate} {...props}>
                                        {props.children}
                                    </CampaignJournalTargetLink>
                                )}
                            />
                        )}
                    </ResultGroupList>
                    <ResultGroupList group={data.notes} title="Notas" icon={NotebookPen} color={color} testId="journal-search-notes">
                        {(hit) => (
                            <ResultRow
                                key={hit.id}
                                title={hit.title}
                                excerpt={hit.excerpt}
                                query={data.query}
                                badge={hit.shared ? "compartilhada" : "minha nota"}
                                link={(props) => (
                                    <CampaignJournalTargetLink campaignId={campaignId} target={{ noteId: hit.id }} onClick={onNavigate} {...props}>
                                        {props.children}
                                    </CampaignJournalTargetLink>
                                )}
                            />
                        )}
                    </ResultGroupList>
                </div>
            )}
        </div>
    )
}
