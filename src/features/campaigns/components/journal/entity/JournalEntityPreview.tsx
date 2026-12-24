"use client"

import { useMemo, type ReactNode } from "react"
import { FileUser, RotateCw, SearchX } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/core/ui/skeleton"
import { EntityPopoverActions } from "@/features/rules/components/entity-popover"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../../journal/constants"
import { KIND_ICONS, KIND_TONES } from "../../../journal/entity-visuals"
import { relationText } from "../../../journal/relations"
import type { JournalMentionDto, JournalPreviewDto } from "../../../journal/types"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { useJournalPreview } from "../../../hooks/useJournalMentions"
import { EntryDetails } from "../EntryDetails"
import { JournalBody } from "../JournalBody"
import { EntryStatusChip } from "../journal-ui"
import { KnowledgeList } from "../knowledge/KnowledgeList"
import { InsidePreviewContext, JournalMentionsProvider, useEntityDetails } from "./entity-context"
import { JournalMentionBadge, MentionCardsContext } from "./JournalMentionBadge"

const RELATIONS = 4

function PreviewSkeleton() {
    return (
        <div className="space-y-3 motion-reduce:[&_*]:animate-none" role="status">
            <span className="sr-only">Carregando detalhes…</span>
            <div className="flex gap-3">
                <Skeleton className="size-16 shrink-0 rounded-xl" />
                <div className="flex-1 space-y-2 pt-1">
                    <Skeleton className="h-4 w-40 max-w-full" />
                    <Skeleton className="h-4 w-24" />
                </div>
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-11/12" />
            <Skeleton className="h-3 w-2/3" />
        </div>
    )
}

/** O resumo tem as próprias menções: as do texto em volta (e o formato de cartão dele) não valem aqui dentro. */
function PreviewScope({ preview: { entry, lastSeen }, children }: { preview: JournalPreviewDto; children: ReactNode }) {
    const mentions = useMemo<JournalMentionDto[]>(() => (lastSeen && !entry.mentions.some((mention) => mention.id === lastSeen.id) ? [...entry.mentions, { ...lastSeen, status: null, portraitUrl: null }] : entry.mentions), [entry.mentions, lastSeen])
    return (
        <InsidePreviewContext.Provider value={true}>
            <MentionCardsContext.Provider value={false}>
                <JournalMentionsProvider mentions={mentions} catalogImages={entry.catalogImages}>{children}</JournalMentionsProvider>
            </MentionCardsContext.Provider>
        </InsidePreviewContext.Provider>
    )
}

function PreviewContent({ campaignId, preview, inline }: { campaignId: string; preview: JournalPreviewDto; inline: boolean }) {
    const details = useEntityDetails()
    const { entry, sheet, lastSeen, imageUrl } = preview
    const Icon = KIND_ICONS[entry.kind]
    const empty = !entry.body.trim() && !entry.details && !entry.relations.length && !sheet && !lastSeen && !entry.knowledge?.length
    return (
        <div className="space-y-3 text-sm">
            <header className="flex gap-3">
                {imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imageUrl} alt={`Retrato de ${entry.title}`} className="size-16 shrink-0 rounded-xl border border-white/10 object-cover" />
                ) : (
                    <span className={cn("grid size-16 shrink-0 place-items-center rounded-xl border", KIND_TONES[entry.kind])}>
                        <Icon className="size-6" aria-hidden />
                    </span>
                )}
                <div className="min-w-0 space-y-1">
                    <p className="break-words font-semibold text-white">{entry.title}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                        {JOURNAL_ENTRY_KIND_LABELS[entry.kind]}
                        <EntryStatusChip status={entry.status} />
                        {entry.master?.visibility.mode === "master" && <span className="text-amber-300">Só mestre</span>}
                    </p>
                    {entry.aliases.length > 0 && <p className="text-xs text-white/60">Também conhecido como {entry.aliases.join(", ")}</p>}
                </div>
            </header>
            {empty && <p className="text-white/60">Ainda não há nada escrito aqui.</p>}
            <JournalBody campaignId={campaignId} mentions={entry.mentions} images={entry.images}>
                {entry.body}
            </JournalBody>
            <EntryDetails campaignId={campaignId} details={entry.details} />
            <KnowledgeList campaignId={campaignId} items={entry.knowledge} title={entry.master ? "O que se sabe" : undefined} />
            {(lastSeen || sheet || entry.relations.length > 0) && (
                <dl className="space-y-2 text-xs [&_dt]:mb-0.5 [&_dt]:font-semibold [&_dt]:text-white/50">
                    {lastSeen && (
                        <div>
                            <dt>Última aparição</dt>
                            <dd>
                                <JournalMentionBadge campaignId={campaignId} id={lastSeen.id} kind={lastSeen.kind} label={lastSeen.title} />
                            </dd>
                        </div>
                    )}
                    {entry.relations.length > 0 && (
                        <div>
                            <dt>Relações</dt>
                            <dd className="flex flex-wrap gap-1">
                                {entry.relations.slice(0, RELATIONS).map((relation) => (
                                    <span key={relation.id ?? relation.entryId} className="inline-flex max-w-full items-center">
                                        {relationText(relation) && <span className="text-white/60">{relationText(relation)}:</span>}
                                        <JournalMentionBadge campaignId={campaignId} id={relation.entryId} kind={relation.kind} label={relation.title} />
                                    </span>
                                ))}
                                {entry.relations.length > RELATIONS && <span className="text-white/60">e mais {entry.relations.length - RELATIONS}</span>}
                            </dd>
                        </div>
                    )}
                    {sheet && (
                        <div>
                            <dt>Ficha</dt>
                            <dd className="flex flex-wrap items-center gap-2 text-white/85">
                                {sheet.name}
                                {sheet.detail && <span className="text-white/60">{sheet.detail}</span>}
                                {details && !inline && (
                                    <Button size="sm" variant="outline" onClick={() => details.openSheet(sheet)}>
                                        <FileUser aria-hidden /> Ver ficha
                                    </Button>
                                )}
                            </dd>
                        </div>
                    )}
                </dl>
            )}
        </div>
    )
}

/**
 * Resumo de uma entrada: o conteúdo do tooltip e do bloco "Ficha". Sem `onOpen`, aparece dentro do próprio texto. O
 * servidor já tirou o que o leitor não pode ver; erro e acesso perdido são ditos sem o nome do alvo.
 */
export function JournalEntityPreview({ campaignId, id, kind, onOpen, close, menu }: { campaignId: string; id: string; kind: JournalEntryKind; onOpen?: () => void; close?: () => void; menu?: ReactNode }) {
    const preview = useJournalPreview(campaignId, id)
    const lost = preview.isError && lostAccess(preview.error)
    if (lost || (preview.isError && !preview.data)) {
        return (
            <div className="space-y-2 text-sm" role="alert">
                {lost ? (
                    <p className="flex items-center gap-2 text-white/70">
                        <SearchX className="size-4 shrink-0" aria-hidden /> Esta entrada não está mais disponível.
                    </p>
                ) : (
                    <>
                        <p className="text-white/70">Não foi possível carregar os detalhes.</p>
                        <Button size="sm" variant="outline" onClick={() => void preview.refetch()} disabled={preview.isFetching}>
                            <RotateCw className={cn(preview.isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden /> Tentar de novo
                        </Button>
                    </>
                )}
            </div>
        )
    }
    if (!preview.data) return <PreviewSkeleton />
    return (
        <div data-testid={`journal-preview-${id}`} data-kind={kind}>
            <PreviewScope preview={preview.data}>
                <PreviewContent campaignId={campaignId} preview={preview.data} inline={!close} />
            </PreviewScope>
            {close && <EntityPopoverActions onOpen={onOpen} menu={menu} close={close} />}
        </div>
    )
}
