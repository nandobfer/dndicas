"use client"

import { useState } from "react"
import { ChevronDown, Link2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { CampaignJournalTargetLink } from "../../journal/journal-navigation"
import { KIND_ICONS } from "../../../journal/entity-visuals"
import { useTimeline, useTimelineActions } from "./timeline-context"

const PAGE = 12

/** O que o diário diz que aconteceu e ainda não tem lugar no plano, na ordem da história. */
export function LooseFacts() {
    const { loose, filter, content } = useTimeline()
    const { campaign, editable, ask } = useTimelineActions()
    const [open, setOpen] = useState(false)
    const [shown, setShown] = useState(PAGE)
    if (!loose.length || filter) return null
    return (
        <section aria-label="Vivido fora do plano" className="rounded-2xl border border-emerald-300/25 bg-emerald-500/[0.06]" data-testid="timeline-loose-facts">
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span className="font-semibold">Vivido fora do plano</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs tabular-nums text-white/70">{loose.length}</span>
                <ChevronDown className={cn("ml-auto size-4 text-white/60 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
            </button>
            {open && (
                <div className="space-y-2 px-3 pb-3">
                    <ol className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">
                        {loose.slice(0, shown).map((fact) => {
                            const Icon = KIND_ICONS[fact.kind]
                            return (
                                <li key={fact.entryId} className="flex min-w-0 flex-col gap-1 rounded-xl border border-white/10 bg-black/20 p-2.5 text-sm">
                                    <span className="flex min-w-0 items-center gap-1.5">
                                        <Icon className="size-3.5 shrink-0 text-emerald-200" aria-hidden />
                                        <CampaignJournalTargetLink campaignId={campaign.id} target={{ entryId: fact.entryId, kind: fact.kind }} className="min-w-0 truncate font-medium text-white underline-offset-2 hover:underline">
                                            {fact.title}
                                        </CampaignJournalTargetLink>
                                    </span>
                                    {fact.label && <span className="text-xs text-white/50">{fact.label}</span>}
                                    {fact.excerpt && <span className="line-clamp-2 text-xs text-white/65">{fact.excerpt}</span>}
                                    {editable && content.nodes.length > 0 && (
                                        <Button size="sm" variant="ghost" className="mt-auto self-start" aria-label={`Ligar ${fact.title} a um item`} onClick={() => ask({ type: "fact", entryId: fact.entryId })}>
                                            <Link2 aria-hidden /> Ligar a um item
                                        </Button>
                                    )}
                                </li>
                            )
                        })}
                    </ol>
                    {shown < loose.length && (
                        <Button size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>
                            Mostrar mais
                        </Button>
                    )}
                </div>
            )}
        </section>
    )
}
