"use client"

import { useState } from "react"
import { BookOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { JournalWindowFrame, JournalWindowShell } from "@/features/campaign-shared/journal/JournalWindowShell"
import { useMaddoxJournalSummary } from "../../hooks/useMaddoxJournal"
import { RarityChip, RigorChip, rigorColor } from "../campaigns/campaign-visuals"
import { JournalNavigationProvider, useLocalJournalNavigation } from "./journal-navigation"
import { JournalView } from "./JournalView"

/**
 * Botão "Diário" da mesa (DND-77): abre o diário numa janela de vidro sobre a mesa, sem sair do jogo. A página
 * `/campanhas-maddox/[id]/diario` continua existindo (menu, links de fora da mesa).
 */
export function JournalWindowButton({ campaignId, "data-testid": testId = "journal-link" }: { campaignId: string; "data-testid"?: string }) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid={testId}>
                <BookOpen aria-hidden /> Diário
            </Button>
            <JournalWindow campaignId={campaignId} open={open} onOpenChange={setOpen} />
        </>
    )
}

/** Janela do diário: tela cheia no celular, centralizada no desktop, com rolagem própria (a mesa por trás não se move). */
export function JournalWindow({ campaignId, open, onOpenChange }: { campaignId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
    return (
        <JournalWindowShell open={open} onOpenChange={onOpenChange}>
            <JournalWindowBody campaignId={campaignId} />
        </JournalWindowShell>
    )
}

function JournalWindowBody({ campaignId }: { campaignId: string }) {
    const summary = useMaddoxJournalSummary(campaignId)
    const navigation = useLocalJournalNavigation()
    const data = summary.data
    const color = data ? rigorColor(data.rigor) : undefined

    return (
        <JournalWindowFrame
            color={color}
            title={data ? `Diário — ${data.name}` : "Diário da campanha"}
            chips={
                data ? (
                    <>
                        <RigorChip rigor={data.rigor} />
                        {data.turnNumber > 0 && <RarityChip color={rigorColor(data.rigor)}>Turno {data.turnNumber}</RarityChip>}
                    </>
                ) : null
            }
            description="Capítulos, imagens, NPCs, locais, missões, anotações e o grupo — só o que os jogadores já sabem."
            loading={summary.isLoading}
            error={summary.isError ? (summary.error ?? true) : null}
            onRetry={() => void summary.refetch()}
        >
            {data ? (
                <JournalNavigationProvider value={navigation}>
                    <JournalView summary={data} />
                </JournalNavigationProvider>
            ) : null}
        </JournalWindowFrame>
    )
}
