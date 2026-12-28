"use client"

import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
import type { useGlobalSearch } from "@/core/hooks/useGlobalSearch"
import { EntityList } from "@/features/rules/components/entity-list"
import { rarityColors } from "@/lib/config/colors"
import { useCampaignJournalSearch } from "../../hooks/useCampaignJournal"
import { useJournalWindows } from "../../hooks/useJournalWindows"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { JournalSearchGroups } from "../journal/JournalSearchGroups"

type Props = { campaignId: string; source: "all" | "journal" | "catalog"; catalog: ReturnType<typeof useGlobalSearch> }

function Failure({ label, retry }: { label: string; retry: () => void }) {
    return <div role="alert">{label} indisponível <Button size="sm" variant="ghost" onClick={retry}>Tentar de novo</Button></div>
}

export default function CampaignSearchResults({ campaignId, source, catalog }: Props) {
    const term = catalog.query.trim()
    const [page, setPage] = useState<{ term: string; limit: number }>({ term, limit: JOURNAL_LIMITS.searchGroup })
    if (page.term !== term) setPage({ term, limit: JOURNAL_LIMITS.searchGroup })
    const journal = source !== "catalog"
    const entities = source !== "journal"
    const search = useCampaignJournalSearch(campaignId, journal ? term : "", page.limit)
    const open = useJournalWindows(campaignId)
    const data = !search.pending && !search.isError && search.ready ? search.data : undefined
    const more = data && (data.entries.hasMore || data.notes.hasMore) && page.limit < JOURNAL_LIMITS.searchMax
    const short = term.length < JOURNAL_LIMITS.queryMin
    const waiting = catalog.isLoading || catalog.isSearching
    const emptyJournal = data && !data.entries.items.length && !data.notes.items.length && !data.state && !search.isFetching
    const emptyCatalog = !waiting && !catalog.isError && !catalog.results.length
    if (!term) return <p className="p-6 text-center text-sm text-white/60">O que você procura?</p>
    if ((!journal || emptyJournal) && (!entities || emptyCatalog)) return <p className="p-6 text-center text-sm">Nenhum resultado para “{term}”</p>
    return (
        <div className="space-y-4 p-1 text-sm text-white/80">
            {journal && <section className="min-h-24 space-y-2">
                <h2 className="font-semibold">Diário da campanha</h2>
                {short ? <p>Digite ao menos {JOURNAL_LIMITS.queryMin} caracteres para buscar no Diário.</p>
                    : search.pending ? <p role="status">Buscando…</p>
                    : search.isError ? <Failure label="Diário" retry={() => void search.refetch()} />
                    : data ? <>
                        {emptyJournal && !waiting && <p>Sem correspondências no Diário.</p>}
                        <JournalSearchGroups data={data} color={rarityColors.rare} canExpand={more}
                            link={(target, props) => <button type="button" {...props} className={`${props.className} w-full text-left`} onClick={() => open(target)} />} />
                        {more && <Button size="sm" variant="outline" disabled={search.isFetching}
                            onClick={() => setPage({ term, limit: Math.min(page.limit + JOURNAL_LIMITS.searchGroup, JOURNAL_LIMITS.searchMax) })}>
                            Mostrar mais resultados do Diário
                        </Button>}
                        {search.isFetching && <p role="status">Buscando…</p>}
                    </> : <p role="status">Buscando…</p>}
            </section>}
            {entities && <section className="space-y-2">
                <h2 className="font-semibold">Catálogo</h2>
                {waiting && <p role="status">Buscando…</p>}
                {emptyCatalog && !search.pending && !search.isFetching && <p>Sem correspondências no Catálogo.</p>}
                {!!catalog.results.length && <EntityList items={catalog.results} entityType="Mixed" isLoading={false}
                    hasNextPage={catalog.hasNextPage} isFetchingNextPage={catalog.isFetchingNextPage} onLoadMore={catalog.loadMore} />}
                {catalog.isError && <Failure label="Catálogo" retry={() => void catalog.refetch()} />}
            </section>}
        </div>
    )
}
