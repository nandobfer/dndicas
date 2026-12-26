"use client"

import { useContext } from "react"
import { Flag } from "lucide-react"
import { JournalListState } from "@/features/campaign-shared/journal/JournalLists"
import { apiErrorMessage } from "@/lib/api"
import { CONCLUSION_SECTIONS, CONCLUSION_SECTION_LABELS } from "../../conclusion/constants"
import type { RecollectionDto } from "../../conclusion/types"
import { useCampaignRecollection } from "../../hooks/useCampaignJournal"
import { CampaignQuery } from "../call/CampaignCallProvider"
import { JournalEntryCard } from "./JournalEntryCard"

/** Aba Recordação (DND-173): como a história terminou, só com os textos que esta pessoa pode ler. O epílogo do personagem dela abre a página. */
export function JournalRecollection({ campaignId, name, color }: { campaignId: string; name: string; color: string }) {
    const { data, isLoading, isError, error, refetch } = useCampaignRecollection(campaignId)
    const cover = useContext(CampaignQuery)?.data?.coverUrl
    const items = data?.items ?? []
    // Quem perdeu o acesso não continua lendo o que estava guardado.
    if (isLoading || isError || !items.length)
        return <JournalListState loading={isLoading} error={isError} errorText={isError ? apiErrorMessage(error, "Não foi possível carregar a recordação.") : undefined} empty={!items.length} emptyText="Nenhum texto do final por aqui ainda." icon={Flag} onRetry={() => void refetch()} />
    const mine = items.filter((item) => item.mine)
    const groups = [
        { key: "mine", title: mine.length > 1 ? "Os epílogos dos seus personagens" : "O epílogo do seu personagem", rows: mine },
        ...CONCLUSION_SECTIONS.map((section) => ({ key: section, title: CONCLUSION_SECTION_LABELS[section], rows: items.filter((item) => item.section === section && !item.mine) })),
    ].filter((group) => group.rows.length)
    return (
        <div className="space-y-6" data-testid="journal-recollection">
            <header className="relative overflow-hidden rounded-xl border border-white/10" style={{ background: `radial-gradient(circle at 10% 0%, ${color}40, transparent 60%)` }}>
                {cover && <img src={cover} alt="" className="h-40 w-full object-cover sm:h-56" />}
                <div className="space-y-1 p-5">
                    <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-white/70">
                        <Flag className="size-4" style={{ color }} aria-hidden /> Fim da história
                    </p>
                    <h2 className="break-words text-2xl font-semibold text-white">{name}</h2>
                </div>
            </header>
            {groups.map((group) => (
                <Group key={group.key} title={group.title} rows={group.rows} campaignId={campaignId} color={color} />
            ))}
        </div>
    )
}

const Group = ({ title, rows, campaignId, color }: { title: string; rows: RecollectionDto["items"]; campaignId: string; color: string }) => (
    <section aria-label={title} className="space-y-3">
        <h3 className="text-base font-semibold text-white">{title}</h3>
        {rows.map(({ entry }) => (
            <JournalEntryCard key={entry.id} entry={entry} campaignId={campaignId} color={color} highlighted={false} />
        ))}
    </section>
)
