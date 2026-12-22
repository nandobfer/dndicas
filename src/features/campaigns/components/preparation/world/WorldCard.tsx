"use client"

import { FileUser, Library, Link2, TriangleAlert } from "lucide-react"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_VISIBILITY_LABELS } from "../../../journal/constants"
import type { WorldRecordDto } from "../../../world/types"
import { KIND_ICONS } from "../../journal/JournalEntryList"
import { EntryStatusChip } from "../../journal/journal-ui"
import { PreparationThumbnail } from "../PreparationThumbnail"

const RELATIONS_SHOWN = 3

/** Resumo de um registro na lista; o cartão inteiro abre o registro. */
export function WorldCard({ record, onOpen }: { record: WorldRecordDto; onOpen: () => void }) {
    const { entry, sheet, catalog } = record
    const Icon = KIND_ICONS[entry.kind]
    const master = entry.master
    const warning = record.sheetRemoved
        ? "A ficha saiu da mesa"
        : record.duplicates.length
          ? "Ficha em mais de um registro"
          : record.removedRelations.length
            ? "Relação com registro removido"
            : null
    return (
        <button
            type="button"
            onClick={onOpen}
            data-testid={`world-card-${entry.id}`}
            className="flex h-full w-full gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left transition-colors hover:border-primary/50 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
            {record.imageUrl ? (
                <PreparationThumbnail src={record.imageUrl} alt="" aspect="square" fit="cover" className="size-16 shrink-0 rounded-lg" />
            ) : (
                <span className="grid size-16 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/30 text-primary">
                    <Icon className="size-6" aria-hidden />
                </span>
            )}
            <span className="min-w-0 flex-1 space-y-1.5">
                <span className="block break-words text-sm font-semibold text-white">{entry.title}</span>
                <span className="flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center gap-1 text-xs text-white/60">
                        {record.imageUrl && <Icon className="size-3" aria-hidden />}
                        {JOURNAL_ENTRY_KIND_LABELS[entry.kind]}
                    </span>
                    <EntryStatusChip status={entry.status} />
                </span>
                {master && (
                    <span className="flex flex-wrap items-center gap-1">
                        {!master.published ? (
                            <RarityChip color={rarityColors.common}>Só na preparação</RarityChip>
                        ) : (
                            <RarityChip color={master.dirty ? rarityColors.legendary : rarityColors.uncommon}>{master.dirty ? "Alterações não publicadas" : `Publicado · ${JOURNAL_VISIBILITY_LABELS[master.visibility.mode]}`}</RarityChip>
                        )}
                    </span>
                )}
                {sheet && (
                    <span className="flex items-center gap-1 text-xs text-white/60">
                        <FileUser className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">Ficha: {sheet.name}</span>
                    </span>
                )}
                {catalog?.name && (
                    <span className="flex items-center gap-1 text-xs text-white/60">
                        <Library className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">Catálogo: {catalog.name}</span>
                    </span>
                )}
                {entry.relations.length > 0 && (
                    <span className="flex items-start gap-1 text-xs text-white/60">
                        <Link2 className="mt-0.5 size-3 shrink-0" aria-hidden />
                        <span className="line-clamp-2 min-w-0 break-words">
                            {entry.relations
                                .slice(0, RELATIONS_SHOWN)
                                .map((relation) => (relation.label ? `${relation.label}: ${relation.title}` : relation.title))
                                .join(" · ")}
                            {entry.relations.length > RELATIONS_SHOWN && ` · +${entry.relations.length - RELATIONS_SHOWN}`}
                        </span>
                    </span>
                )}
                {warning && (
                    <span className="flex items-center gap-1 text-xs text-amber-300">
                        <TriangleAlert className="size-3 shrink-0" aria-hidden /> {warning}
                    </span>
                )}
            </span>
        </button>
    )
}
