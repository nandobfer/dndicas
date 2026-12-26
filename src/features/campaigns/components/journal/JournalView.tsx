"use client"

import { lazy, Suspense, useState } from "react"
import { CalendarClock, Flag, Image as ImageIcon, MapPinned, NotebookPen, BookOpen, ScrollText, Waypoints } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Skeleton } from "@/components/ui/opex/skeleton"
import type { IntegrationTabDef } from "@/features/integrations/components/tabs/IntegrationTabs"
import { JournalLayout } from "@/features/campaign-shared/journal/JournalLayout"
import { announceJournalHash } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_NOTE_KINDS, type CampaignJournalTab, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import type { JournalSummaryDto } from "../../journal/types"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { ViewAsContext } from "../../hooks/useViewAs"
import { AtlasSkeleton } from "../atlas/AtlasSkeleton"
import { NetworkSkeleton } from "../network/NetworkSkeleton"
import { useCampaignJournalNavigation } from "./journal-navigation"
import { JournalEntryList, KIND_ICONS, StatusFilter } from "./JournalEntryList"
import type { JournalEntryEditorStart } from "./JournalEntryEditor"
import { JournalMasterProvider } from "./JournalMasterProvider"
import { JournalRecollection } from "./JournalRecollection"
import { JournalNotes } from "./JournalNotes"
import { JournalSearch } from "./JournalSearch"
import { JournalSessions } from "./JournalSessions"
import { JournalStateAside } from "./JournalStateAside"
import { JournalGallery } from "./JournalGallery"
import { JournalChronology } from "./timeline/JournalChronology"
import { ViewAsNotice, ViewAsSelect } from "./ViewAsBar"

const JournalAtlas = lazy(() => import("../atlas/JournalAtlas").then((module) => ({ default: module.JournalAtlas })))

const JournalNetwork = lazy(() => import("../network/JournalNetwork").then((module) => ({ default: module.JournalNetwork })))

/** Abas de um único tipo de entrada. */
const KIND_TABS: Partial<Record<CampaignJournalTab, JournalEntryKind>> = {
    capitulos: "chapter",
    personagens: "character",
    npcs: "npc",
    locais: "location",
    faccoes: "faction",
    missoes: "quest",
    itens: "item",
}

/**
 * Corpo do diário das campanhas com mestre humano (DND-102), comum à página `/campanhas/[id]/diario` e às janelas do
 * lobby e da mesa. Aba, filtros e âncora vêm da navegação do provedor (URL na página, estado local na janela).
 */
export function JournalView({ summary, color, start }: { summary: JournalSummaryDto; color: string; start?: JournalEntryEditorStart | null }) {
    const [as, setAs] = useState<string | null>(null)
    const members = ((summary.canEdit && summary.members) || []).filter((member) => !member.blocked)
    // Quem saiu da campanha ou perdeu o acesso enquanto era visto devolve o mestre à própria leitura.
    const viewed = members.find((member) => member.memberId === as)
    if (!members.length) return <JournalContent summary={summary} color={color} start={start} />
    return (
        <div className="space-y-4">
            <div className="flex justify-end">
                <ViewAsSelect members={members} value={viewed?.memberId ?? null} onChange={setAs} />
            </div>
            {viewed ? (
                <ViewAsContext.Provider key={viewed.memberId} value={viewed.memberId}>
                    <ViewAsNotice name={viewed.name} notes />
                    <ViewedJournal campaignId={summary.campaignId} color={color} />
                </ViewAsContext.Provider>
            ) : (
                <JournalContent summary={summary} color={color} start={start} />
            )}
        </div>
    )
}

/** O diário como o servidor o entrega à pessoa escolhida. */
function ViewedJournal({ campaignId, color }: { campaignId: string; color: string }) {
    const summary = useCampaignJournalSummary(campaignId)
    // O erro vem antes: quem perdeu o acesso não continua sendo visto pelo que estava guardado.
    if (summary.isError) return <ErrorState title="Não foi possível carregar o diário desta pessoa" onRetry={() => void summary.refetch()} />
    if (summary.data) return <JournalContent summary={summary.data} color={color} />
    return <Skeleton className="h-96 w-full rounded-xl" aria-label="Carregando o diário desta pessoa" />
}

function JournalContent({ summary, color, start }: { summary: JournalSummaryDto; color: string; start?: JournalEntryEditorStart | null }) {
    const navigation = useCampaignJournalNavigation()
    if (!navigation) throw new Error("JournalView precisa de um CampaignJournalNavigationProvider")
    const { tab, noteKind, status } = navigation
    const [term, setTerm] = useState("")
    const { counts, campaignId } = summary

    const tabs: IntegrationTabDef<CampaignJournalTab>[] = [
        { id: "capitulos", label: "Capítulos", icon: KIND_ICONS.chapter, badge: counts.chapter },
        // Quem não tem nada do final para ler não fica sabendo que ele existe.
        ...(summary.recollection || tab === "recordacao" ? [{ id: "recordacao" as const, label: "Recordação", icon: Flag }] : []),
        { id: "sessoes", label: "Sessões", icon: ScrollText },
        { id: "cronologia", label: "Cronologia", icon: CalendarClock },
        { id: "galeria", label: "Galeria", icon: ImageIcon, badge: counts.images },
        { id: "personagens", label: "Personagens", icon: KIND_ICONS.character, badge: counts.character },
        { id: "npcs", label: "NPCs", icon: KIND_ICONS.npc, badge: counts.npc },
        { id: "locais", label: "Locais", icon: KIND_ICONS.location, badge: counts.location },
        { id: "faccoes", label: "Facções", icon: KIND_ICONS.faction, badge: counts.faction },
        { id: "missoes", label: "Missões", icon: KIND_ICONS.quest, badge: counts.quest },
        { id: "itens", label: "Itens", icon: KIND_ICONS.item, badge: counts.item },
        { id: "atlas", label: "Atlas", icon: MapPinned },
        { id: "rede", label: "Rede", icon: Waypoints },
        { id: "anotacoes", label: "Anotações", icon: BookOpen, badge: JOURNAL_NOTE_KINDS.reduce((sum, value) => sum + counts[value], 0) },
        { id: "notas", label: summary.canEdit ? "Notas" : "Minhas notas", icon: NotebookPen, badge: counts.notes },
    ]
    const kind = KIND_TABS[tab]
    const statusFilter: JournalEntryStatus | null = status === "todas" ? null : status

    return (
        <JournalMasterProvider summary={summary} initial={start}>
                <JournalLayout
                    color={color}
                    tabs={tabs}
                    tab={tab}
                    onSelectTab={navigation.selectTab}
                    search={
                        <JournalSearch
                            campaignId={campaignId}
                            color={color}
                            term={term}
                            onTermChange={setTerm}
                            onNavigate={() => {
                                setTerm("")
                                if (!navigation.local) announceJournalHash()
                            }}
                        />
                    }
                    aside={<JournalStateAside summary={summary} color={color} />}
                >
                    {kind && (
                        <div className="space-y-4">
                            <StatusFilter kind={kind} value={status} onChange={navigation.selectStatus} />
                            <JournalEntryList key={kind} campaignId={campaignId} color={color} kinds={[kind]} status={statusFilter} createKind={kind} />
                        </div>
                    )}
                    {tab === "anotacoes" && (
                        <div className="space-y-4">
                            <GlassSelector options={JOURNAL_NOTE_KINDS.map((value) => ({ value, label: JOURNAL_ENTRY_KIND_LABELS[value] }))} value={noteKind} onChange={(value) => navigation.selectNoteKind(value as typeof noteKind)} size="sm" layoutId="journal-note-kind" />
                            <JournalEntryList key={noteKind} campaignId={campaignId} color={color} kinds={[noteKind]} createKind={noteKind} />
                        </div>
                    )}
                    {tab === "atlas" && (
                        <Suspense fallback={<AtlasSkeleton />}>
                            <JournalAtlas campaignId={campaignId} />
                        </Suspense>
                    )}
                    {tab === "rede" && (
                        <Suspense fallback={<NetworkSkeleton />}>
                            <JournalNetwork campaignId={campaignId} members={summary.members ?? []} />
                        </Suspense>
                    )}
                    {tab === "recordacao" && <JournalRecollection campaignId={campaignId} name={summary.name} color={color} />}
                    {tab === "sessoes" && <JournalSessions campaignId={campaignId} editable={summary.status === "active"} />}
                    {tab === "cronologia" && <JournalChronology campaignId={campaignId} color={color} />}
                    {tab === "galeria" && <JournalGallery campaignId={campaignId} color={color} />}
                    {tab === "notas" && <JournalNotes campaignId={campaignId} color={color} owner={summary.canEdit} />}
                </JournalLayout>
        </JournalMasterProvider>
    )
}
