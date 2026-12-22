"use client"

import { entityIcons } from "@/features/rules/components/entity-icons"
import { MentionBadge } from "@/features/rules/components/mention-badge"
import { useJournalMentions } from "./entity-context"

/** Menção do catálogo no diário: miniatura quando a entidade tem uma, senão o ícone do tipo. */
export function CatalogMentionBadge({ id, type, label, focusable }: { id: string; type: string; label: string; focusable?: boolean }) {
    const Icon = entityIcons[type] ?? entityIcons.Regra!
    return <MentionBadge id={id} type={type} label={label} focusable={focusable} icon={<Icon className="size-3.5 shrink-0" aria-hidden />} imageUrl={useJournalMentions()?.catalogImage(type, id)} />
}
