"use client"

import { useState } from "react"
import { Loader2, Mic } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import type { JournalEntryInput } from "../../journal/schema"
import { parseSourceOffset } from "../../journal/links"
import { clock } from "../../recordings/types"
import { useCampaignJournalRecordings } from "../../hooks/useCampaignJournal"

type Source = JournalEntryInput["sources"][number]

/** Vincula uma sessão gravada real à entrada (nova ou existente), com o momento opcional contado do início da sessão. */
export function SourcePicker({ campaignId, value, onAdd }: { campaignId: string; value: Source[]; onAdd: (source: Source) => void }) {
    const [open, setOpen] = useState(false)
    const [selected, setSelected] = useState("")
    const [moment, setMoment] = useState("")
    const recordings = useCampaignJournalRecordings(campaignId, open)
    const items = recordings.data?.pages.flatMap((page) => page.items) ?? []
    const session = items.find((item) => item.id === selected)
    const offset = parseSourceOffset(moment)
    const at = session && typeof offset === "number" ? session.startedAt + offset : null
    const invalid = offset === undefined || (session !== undefined && at !== null && at > session.endedAt)
    const repeated = session !== undefined && value.some((source) => source.kind === "recording" && source.recordingId === session.id && source.at === at)

    if (!open) {
        return (
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                <Mic aria-hidden /> Vincular sessão gravada
            </Button>
        )
    }
    if (recordings.isLoading) return <Loader2 className="h-4 w-4 animate-spin" aria-label="Carregando sessões gravadas" />
    if (recordings.isError) {
        return (
            <p className="text-xs text-destructive" role="alert">
                {apiErrorMessage(recordings.error, "Não foi possível carregar as sessões gravadas.")}{" "}
                <button type="button" className="underline" onClick={() => void recordings.refetch()}>
                    Tentar de novo
                </button>
            </p>
        )
    }
    if (!items.length) return <p className="text-xs text-white/50">Nenhuma sessão gravada nesta campanha.</p>
    return (
        <div className="space-y-1.5" data-testid="journal-source-picker">
            <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-48 flex-1">
                    <Select value={selected} onValueChange={setSelected}>
                        <SelectTrigger aria-label="Sessão gravada">
                            <SelectValue placeholder="Escolha a sessão" />
                        </SelectTrigger>
                        <SelectContent>
                            {items.map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                    {new Date(item.startedAt).toLocaleString("pt-BR")} · {clock(item.duration)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <Input className="w-40" aria-label="Momento da sessão (opcional)" placeholder="Momento (0:12:30)" value={moment} onChange={(event) => setMoment(event.target.value)} />
                <Button
                    size="sm"
                    disabled={!session || invalid || repeated}
                    onClick={() => {
                        if (!session) return
                        onAdd({ kind: "recording", recordingId: session.id, at, lineId: null })
                        setOpen(false)
                        setSelected("")
                        setMoment("")
                    }}
                >
                    Vincular
                </Button>
            </div>
            {invalid && (
                <p className="text-xs text-amber-300" role="alert">
                    Use h:mm:ss ou mm:ss, contado do início e dentro da duração da sessão.
                </p>
            )}
            {repeated && <p className="text-xs text-white/50">Esta fonte já está na entrada.</p>}
            {recordings.hasNextPage && (
                <Button size="sm" variant="ghost" disabled={recordings.isFetchingNextPage} onClick={() => void recordings.fetchNextPage()}>
                    Carregar sessões mais antigas
                </Button>
            )}
        </div>
    )
}
