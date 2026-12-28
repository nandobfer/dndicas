"use client"

import type { ReactNode } from "react"
import { BookOpen, NotebookPen, Signpost } from "lucide-react"
import { ResultGroup, ResultGroupList, ResultRow, type ResultLinkSlotProps } from "@/features/campaign-shared/journal/SearchResults"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS } from "../../journal/constants"
import type { CampaignJournalTarget } from "../../journal/links"
import type { JournalSearchDto } from "../../journal/types"

export function JournalSearchGroups({ data, color, link, canExpand }: {
    data: JournalSearchDto
    color: string
    link: (target: CampaignJournalTarget, props: ResultLinkSlotProps) => ReactNode
    canExpand?: boolean
}) {
    return (
        <div className="space-y-3" data-testid="journal-search-results">
            {data.state && (
                <ResultGroup title="Situação atual" icon={Signpost} color={color} testId="journal-search-state">
                    <ResultRow
                        title="Situação atual"
                        excerpt={data.state.excerpt}
                        query={data.query}
                        link={(props) => link({ tab: "capitulos" }, props)}
                    />
                </ResultGroup>
            )}
            <ResultGroupList showHint={!canExpand} group={data.entries} title="Entradas" icon={BookOpen} color={color} testId="journal-search-entries">
                {(hit) => (
                    <ResultRow
                        key={hit.id}
                        title={hit.title}
                        excerpt={hit.excerpt}
                        query={data.query}
                        badge={`${JOURNAL_ENTRY_KIND_LABELS[hit.kind]}${hit.status ? ` · ${JOURNAL_STATUS_LABELS[hit.status]}` : ""}${hit.masterOnly ? " · só mestre" : ""}`}
                        link={(props) => link({ entryId: hit.id, kind: hit.kind }, props)}
                    />
                )}
            </ResultGroupList>
            <ResultGroupList showHint={!canExpand} group={data.notes} title="Notas" icon={NotebookPen} color={color} testId="journal-search-notes">
                {(hit) => (
                    <ResultRow
                        key={hit.id}
                        title={hit.title}
                        excerpt={hit.excerpt}
                        query={data.query}
                        badge={hit.shared ? "compartilhada" : "minha nota"}
                        link={(props) => link({ noteId: hit.id }, props)}
                    />
                )}
            </ResultGroupList>
        </div>
    )
}
