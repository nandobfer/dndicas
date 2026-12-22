"use client"

import { BookMarked } from "lucide-react"
import { ChapterCard } from "@/features/campaign-shared/journal/ChapterCard"
import { useMaddoxJournalChapters } from "../../hooks/useMaddoxJournal"
import { JournalListState, JournalText } from "./JournalLists"

/** Capítulos encerrados pelo Maddox (DND-56), do mais recente para o mais antigo, com o resumo. */
export function JournalChapterList({ campaignId, color }: { campaignId: string; color: string }) {
    const chapters = useMaddoxJournalChapters(campaignId)
    const items = chapters.data ?? []
    if (chapters.isLoading || chapters.isError || items.length === 0) {
        return <JournalListState loading={chapters.isLoading} error={chapters.isError} empty={items.length === 0} emptyText="Nenhum capítulo encerrado ainda." icon={BookMarked} onRetry={() => void chapters.refetch()} />
    }
    return (
        <div className="space-y-3" aria-label="Capítulos da campanha">
            {items.map((chapter) => (
                <ChapterCard key={chapter.id} anchor={`capitulo-${chapter.id}`} color={color} testId={`journal-chapter-${chapter.id}`} title={chapter.title} marker={`Turno ${chapter.turnNumber}`}>
                    <JournalText>{chapter.summary}</JournalText>
                </ChapterCard>
            ))}
        </div>
    )
}
