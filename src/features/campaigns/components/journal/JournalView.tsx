"use client"

import { useState } from "react"
import { Bot, CalendarClock, Image as ImageIcon, NotebookPen, BookOpen, ScrollText } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import type { IntegrationTabDef } from "@/features/integrations/components/tabs/IntegrationTabs"
import { JournalLayout } from "@/features/campaign-shared/journal/JournalLayout"
import { announceJournalHash } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_NOTE_KINDS, type CampaignJournalTab, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import type { JournalSummaryDto } from "../../journal/types"
import { useCampaignJournalNavigation } from "./journal-navigation"
import { JournalAgentTab } from "./JournalAgent"
import { JournalEntryList, KIND_ICONS, StatusFilter } from "./JournalEntryList"
import type { JournalEntryEditorStart } from "./JournalEntryEditor"
import { JournalMasterProvider } from "./JournalMasterProvider"
import { JournalNotes } from "./JournalNotes"
import { JournalSearch } from "./JournalSearch"
import { JournalSessions } from "./JournalSessions"
import { JournalStateAside } from "./JournalStateAside"
import { JournalGallery, JournalTimeline } from "./JournalTimeline"
import { JournalMarkdownLinks } from "./journal-ui"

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
    const navigation = useCampaignJournalNavigation()
    if (!navigation) throw new Error("JournalView precisa de um CampaignJournalNavigationProvider")
    const { tab, noteKind, status } = navigation
    const [term, setTerm] = useState("")
    const { counts, campaignId } = summary

    const tabs: IntegrationTabDef<CampaignJournalTab>[] = [
        { id: "capitulos", label: "Capítulos", icon: KIND_ICONS.chapter, badge: counts.chapter },
        { id: "sessoes", label: "Sessões", icon: ScrollText },
        { id: "cronologia", label: "Cronologia", icon: CalendarClock },
        { id: "galeria", label: "Galeria", icon: ImageIcon, badge: counts.images },
        { id: "personagens", label: "Personagens", icon: KIND_ICONS.character, badge: counts.character },
        { id: "npcs", label: "NPCs", icon: KIND_ICONS.npc, badge: counts.npc },
        { id: "locais", label: "Locais", icon: KIND_ICONS.location, badge: counts.location },
        { id: "faccoes", label: "Facções", icon: KIND_ICONS.faction, badge: counts.faction },
        { id: "missoes", label: "Missões", icon: KIND_ICONS.quest, badge: counts.quest },
        { id: "itens", label: "Itens", icon: KIND_ICONS.item, badge: counts.item },
        { id: "anotacoes", label: "Anotações", icon: BookOpen, badge: counts.event + counts.relation + counts.reference },
        { id: "notas", label: summary.canEdit ? "Notas" : "Minhas notas", icon: NotebookPen, badge: counts.notes },
        ...(summary.canUseAgent ? [{ id: "consultar" as const, label: "Consultar", icon: Bot }] : []),
    ]
    // Aba "Consultar" sem a permissão (link antigo): cai na aba padrão.
    const active = tab === "consultar" && !summary.canUseAgent ? "capitulos" : tab
    const kind = KIND_TABS[active]
    const statusFilter: JournalEntryStatus | null = status === "todas" ? null : status

    return (
        <JournalMasterProvider summary={summary} initial={start}>
            <JournalMarkdownLinks campaignId={campaignId}>
                <JournalLayout
                    color={color}
                    tabs={tabs}
                    tab={active}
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
                    {active === "anotacoes" && (
                        <div className="space-y-4">
                            <GlassSelector options={JOURNAL_NOTE_KINDS.map((value) => ({ value, label: JOURNAL_ENTRY_KIND_LABELS[value] }))} value={noteKind} onChange={(value) => navigation.selectNoteKind(value as typeof noteKind)} size="sm" layoutId="journal-note-kind" />
                            <JournalEntryList key={noteKind} campaignId={campaignId} color={color} kinds={[noteKind]} createKind={noteKind} />
                        </div>
                    )}
                    {active === "sessoes" && <JournalSessions campaignId={campaignId} />}
                    {active === "cronologia" && <JournalTimeline campaignId={campaignId} color={color} />}
                    {active === "galeria" && <JournalGallery campaignId={campaignId} color={color} />}
                    {active === "notas" && <JournalNotes campaignId={campaignId} color={color} owner={summary.canEdit} />}
                    {active === "consultar" && <JournalAgentTab campaignId={campaignId} />}
                </JournalLayout>
            </JournalMarkdownLinks>
        </JournalMasterProvider>
    )
}
