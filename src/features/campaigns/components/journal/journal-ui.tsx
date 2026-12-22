"use client"

import { useMemo, type ReactNode } from "react"
import { MarkdownLinkContext, type MarkdownLinkResolver } from "@/components/ui/opex/markdown-links"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS, JOURNAL_VISIBILITY_LABELS, type JournalEntryStatus } from "../../journal/constants"
import { parseJournalLink } from "../../journal/links"
import type { JournalEntryDto } from "../../journal/types"
import { CampaignJournalTargetLink } from "./journal-navigation"

const STATUS_COLORS: Record<JournalEntryStatus, string> = {
    active: rarityColors.rare,
    done: rarityColors.uncommon,
    failed: rarityColors.artifact,
    abandoned: rarityColors.common,
    alive: rarityColors.uncommon,
    dead: rarityColors.artifact,
    missing: rarityColors.legendary,
    unknown: rarityColors.common,
}

export function EntryStatusChip({ status }: { status: JournalEntryStatus | null }) {
    if (!status) return null
    return (
        <span data-testid="journal-entry-status" data-status={status}>
            <RarityChip color={STATUS_COLORS[status]}>{JOURNAL_STATUS_LABELS[status]}</RarityChip>
        </span>
    )
}

export function EntryKindChip({ entry, color }: { entry: Pick<JournalEntryDto, "kind">; color: string }) {
    return <RarityChip color={color}>{JOURNAL_ENTRY_KIND_LABELS[entry.kind]}</RarityChip>
}

/** Estado da entrada só para o mestre: rascunho, versão publicada, alterações pendentes e quem vê. */
export function MasterBadges({ entry }: { entry: JournalEntryDto }) {
    const master = entry.master
    if (!master) return null
    return (
        <span className="flex flex-wrap items-center gap-1" data-testid="journal-master-badges">
            {master.published ? <RarityChip color={rarityColors.uncommon}>Publicada v{master.version}</RarityChip> : <RarityChip color={rarityColors.common}>Rascunho</RarityChip>}
            {master.published && master.dirty && <RarityChip color={rarityColors.legendary}>Alterações não publicadas</RarityChip>}
            <RarityChip color={rarityColors.rare}>
                {JOURNAL_VISIBILITY_LABELS[master.visibility.mode]}
                {master.visibility.mode === "members" ? ` (${master.visibility.memberIds.length})` : ""}
            </RarityChip>
        </span>
    )
}

export function TagList({ tags }: { tags: string[] }) {
    if (tags.length === 0) return null
    return (
        <ul className="flex flex-wrap gap-1" aria-label="Marcadores">
            {tags.map((tag) => (
                <li key={tag} className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/60">
                    {tag}
                </li>
            ))}
        </ul>
    )
}

/**
 * Links internos do Markdown do diário (`#diario:<tipo>:<id>`, `#diario-nota:<id>`): viram o link do diário (na janela,
 * trocam a aba sem sair da mesa). O servidor já trocou por texto puro o que o leitor não vê.
 */
export function JournalMarkdownLinks({ campaignId, children }: { campaignId: string; children: ReactNode }) {
    const resolver = useMemo<MarkdownLinkResolver>(
        () => ({
            render: (href, label) => {
                const target = parseJournalLink(href)
                if (!target) return null
                const className = "text-primary underline underline-offset-2 hover:text-primary/80"
                if ("noteId" in target) {
                    return (
                        <CampaignJournalTargetLink campaignId={campaignId} target={{ noteId: target.noteId }} className={className} data-testid="journal-internal-link">
                            {label}
                        </CampaignJournalTargetLink>
                    )
                }
                return (
                    <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: target.entryId, kind: target.kind ?? "reference" }} className={className} data-testid="journal-internal-link">
                        {label}
                    </CampaignJournalTargetLink>
                )
            },
        }),
        [campaignId],
    )
    return <MarkdownLinkContext.Provider value={resolver}>{children}</MarkdownLinkContext.Provider>
}
