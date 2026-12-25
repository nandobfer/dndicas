"use client"

import { createContext, useContext, type DragEvent, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { cn } from "@/lib/utils"
import { EntityPopover } from "@/features/rules/components/entity-popover"
import { MentionChip } from "@/features/rules/components/mention-badge"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS, type JournalEntryKind } from "../../../journal/constants"
import { carriedEntry, isFaded, KIND_ICONS, KIND_TONES, MENTION_DRAG_TYPE, mentionMarkdown, TOKEN_DRAG_TYPE } from "../../../journal/entity-visuals"
import { journalHref } from "../../../journal/links"
import { requestOpenCampaignJournal } from "../../../journal/open-journal"
import type { JournalMentionDto, JournalPreviewDto } from "../../../journal/types"
import { journalPreviewKey } from "../../../hooks/useJournalMentions"
import { usePreparationVisit } from "../../../hooks/usePreparationTelemetry"
import { useCampaignJournalNavigation } from "../journal-navigation"
import { revealTableWhileDragging } from "../../../tokens/place-token"
import { useEntityDetails, useJournalMentions } from "./entity-context"
import { JournalEntityPreview } from "./JournalEntityPreview"
import { MentionMenu, tokenOrigin } from "./MentionMenu"

export const journalEntityKey = (id: string) => `Diario:${id}`

/** Dentro de um bloco de cartões, as menções aparecem maiores, com retrato. */
export const MentionCardsContext = createContext(false)

/** Abre a entrada pelo caminho da tela: janela por cima no editor, aba do diário na leitura, página fora dele. */
export function useOpenEntry(campaignId: string) {
    const navigation = useCampaignJournalNavigation()
    const details = useEntityDetails()
    const router = useRouter()
    return (id: string, kind: JournalEntryKind) => {
        const target = { entryId: id, kind }
        if (navigation) navigation.go(target)
        else if (details) details.openEntry(id, kind)
        else if (!requestOpenCampaignJournal({ campaignId, target })) router.push(journalHref(campaignId, target))
    }
}

const PORTRAIT = "size-12 shrink-0 rounded-lg object-cover"

function MentionCard({ mention, label }: { mention: JournalMentionDto; label: string }) {
    const Icon = KIND_ICONS[mention.kind]
    return (
        <span className={cn("flex h-full items-center gap-3 rounded-xl border p-2 transition-colors hover:bg-white/10 motion-reduce:transition-none", KIND_TONES[mention.kind], isFaded(mention) && "opacity-70 saturate-50")}>
            {mention.portraitUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mention.portraitUrl} alt="" loading="lazy" draggable={false} className={PORTRAIT} />
            ) : (
                <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-white/5">
                    <Icon className="size-5" aria-hidden />
                </span>
            )}
            <span className="min-w-0">
                <span className="block break-words text-sm font-semibold text-white">{label}</span>
                <span className="block text-xs text-white/60">
                    {JOURNAL_ENTRY_KIND_LABELS[mention.kind]}
                    {mention.status ? ` · ${JOURNAL_STATUS_LABELS[mention.status]}` : ""}
                </span>
            </span>
        </span>
    )
}

/** Badge de uma entrada da campanha: tooltip, detalhes, menu e arraste. Alvo que não existe mais fica riscado, sem ação. */
export function JournalMentionBadge({ campaignId, id, kind, label, focusable = true, className }: { campaignId: string; id: string; kind: JournalEntryKind | null; label: string; focusable?: boolean; className?: string }) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const mentions = useJournalMentions()
    const details = useEntityDetails()
    const cards = useContext(MentionCardsContext)
    const openEntry = useOpenEntry(campaignId)
    const visit = usePreparationVisit()
    const known = mentions?.find(id)
    const mention: JournalMentionDto = known ?? { id, kind: kind ?? "reference", title: label, status: null, portraitUrl: null }
    const Icon = KIND_ICONS[mention.kind]
    if (mentions?.missing(id)) return <MentionChip label={label} type="Removido" muted title="Esta entrada não existe mais." className={className} />

    const open = () => {
        visit?.mentioned()
        openEntry(mention.id, mention.kind)
    }
    const carried = carriedEntry(mention, label || mention.title)
    const drag = (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.setData(MENTION_DRAG_TYPE, JSON.stringify(carried))
        event.dataTransfer.setData("text/plain", mentionMarkdown(carried))
        const origin = details?.edit ? tokenOrigin(client.getQueryData<JournalPreviewDto>(journalPreviewKey(userId, campaignId, id))?.sheet) : null
        if (!origin) return
        event.dataTransfer.setData(TOKEN_DRAG_TYPE, JSON.stringify(origin))
        // A mesa está atrás das janelas: elas ficam transparentes ao arraste até ele terminar.
        if (!details?.editing) revealTableWhileDragging()
    }
    const trigger: ReactNode = cards ? <MentionCard mention={mention} label={label || mention.title} /> : <MentionChip label={label || mention.title} type={JOURNAL_ENTRY_KIND_LABELS[mention.kind]} tone={KIND_TONES[mention.kind]} icon={<Icon className="size-3.5 shrink-0" aria-hidden />} imageUrl={mention.portraitUrl} faded={isFaded(mention)} />
    return (
        <span className={cn(cards ? "block h-full" : "relative mx-0.5 inline-flex max-w-full align-middle", className)}>
            <EntityPopover
                entityKey={journalEntityKey(id)}
                onOpen={open}
                menu={<MentionMenu campaignId={campaignId} mention={mention} carried={carried} onOpen={open} />}
                className="sm:w-96"
                content={({ close }) => <JournalEntityPreview campaignId={campaignId} id={id} kind={mention.kind} onOpen={open} close={close} menu={<MentionMenu campaignId={campaignId} mention={mention} carried={carried} onOpen={open} />} />}
            >
                <a
                    href={journalHref(campaignId, { entryId: id, kind: mention.kind })}
                    data-mention-href={carried.href}
                    data-mention-label={carried.label}
                    draggable
                    onDragStart={drag}
                    tabIndex={focusable ? undefined : -1}
                    className={cn("max-w-full rounded-md no-underline outline-none focus-visible:ring-2 focus-visible:ring-primary/60", cards ? "block h-full rounded-xl" : "inline-flex")}
                    data-testid="journal-internal-link"
                >
                    {trigger}
                </a>
            </EntityPopover>
        </span>
    )
}
