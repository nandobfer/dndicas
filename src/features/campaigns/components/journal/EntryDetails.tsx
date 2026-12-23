"use client"

import type { ReactNode } from "react"
import { CircleCheck, Circle, EyeOff } from "lucide-react"
import { MentionChip } from "@/features/rules/components/mention-badge"
import { cn } from "@/lib/utils"
import { canShareDetail, JOURNAL_DETAIL_FIELDS, JOURNAL_DETAIL_LABELS, QUEST_SCOPE_LABELS, type JournalDetailField } from "../../journal/details"
import type { JournalDetailsDto, JournalMentionDto } from "../../journal/types"
import { CatalogMentionBadge } from "./entity/CatalogMentionBadge"
import { JournalMentionsProvider } from "./entity/entity-context"
import { JournalMentionBadge } from "./entity/JournalMentionBadge"

const Text = ({ children }: { children: string }) => <span className="whitespace-pre-line break-words">{children}</span>

/** Detalhes por tipo de uma entrada. Para o mestre, marca os campos que os jogadores não recebem. */
export function EntryDetails({ campaignId, details, catalogImages, className }: { campaignId: string; details: JournalDetailsDto | null; catalogImages?: Record<string, string>; className?: string }) {
    if (!details) return null
    const badge = (mention: JournalMentionDto) => <JournalMentionBadge campaignId={campaignId} id={mention.id} kind={mention.kind} label={mention.title} />
    const values: Record<JournalDetailField, ReactNode> = {
        location: details.location && badge(details.location),
        bond: details.bond && <Text>{details.bond}</Text>,
        motivation: details.motivation && <Text>{details.motivation}</Text>,
        roleplay: details.roleplay && <Text>{details.roleplay}</Text>,
        steps: details.steps.length > 0 && (
            <ul className="space-y-1">
                {details.steps.map((step, index) => (
                    <li key={index} className={cn("flex items-start gap-1.5", step.done && "text-white/50")}>
                        {step.done ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-400" aria-label="Concluída" /> : <Circle className="mt-0.5 size-3.5 shrink-0 text-white/40" aria-label="Pendente" />}
                        <span className={cn("min-w-0 break-words", step.done && "line-through")}>{step.text}</span>
                    </li>
                ))}
            </ul>
        ),
        reward: details.reward && <Text>{details.reward}</Text>,
        scope: details.scope && <Text>{QUEST_SCOPE_LABELS[details.scope]}</Text>,
        rarity: details.rarity && <Text>{details.rarity}</Text>,
        holder: details.holder && badge(details.holder),
        map: details.map && <Text>{details.map.name}</Text>,
        participants: details.participants.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
                {details.participants.map((item) => (
                    <li key={"entry" in item ? item.entry.id : item.monster.id} className="inline-flex max-w-full items-center gap-0.5">
                        {item.count > 1 && <span className="font-semibold text-white/80">{item.count}×</span>}
                        {"entry" in item ? badge(item.entry) : item.monster.name ? <CatalogMentionBadge id={item.monster.id} type="Monstro" label={item.monster.name} /> : <MentionChip label="Saiu do catálogo" type="Monstro" muted />}
                    </li>
                ))}
            </ul>
        ),
    }
    const shown = JOURNAL_DETAIL_FIELDS.filter((field) => values[field])
    if (!shown.length) return null
    const mentions = [details.location, details.holder, ...details.participants.map((item) => ("entry" in item ? item.entry : null))].filter((mention): mention is JournalMentionDto => !!mention)
    return (
        <JournalMentionsProvider mentions={mentions} catalogImages={catalogImages}>
            <dl className={cn("space-y-2 text-xs text-white/85", className)} aria-label="Detalhes" data-testid="journal-entry-details">
                {shown.map((field) => (
                    <div key={field}>
                        <dt className="mb-0.5 flex items-center gap-1 font-semibold text-white/50">
                            {JOURNAL_DETAIL_LABELS[field]}
                            {details.shared && !(canShareDetail(field) && details.shared.includes(field)) && <EyeOff className="size-3 text-amber-300" role="img" aria-label="Só você vê" />}
                        </dt>
                        <dd>{values[field]}</dd>
                    </div>
                ))}
            </dl>
        </JournalMentionsProvider>
    )
}
