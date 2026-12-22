"use client"

import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS, JOURNAL_VISIBILITY_LABELS, type JournalEntryStatus } from "../../journal/constants"
import type { JournalEntryDto } from "../../journal/types"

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
