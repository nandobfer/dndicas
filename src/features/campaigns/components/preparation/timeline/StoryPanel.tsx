"use client"

import { useState } from "react"
import { ChevronDown, PencilLine, ScrollText } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import type { PlanStory } from "../../../plan/schema"
import { STORY_PART_LABELS, STORY_PARTS } from "../../../plan/story"
import type { JournalMentionDto } from "../../../journal/types"
import { JournalBody } from "../../journal/JournalBody"
import { useTimeline, useTimelineActions } from "./timeline-context"

/** As partes da história que têm texto, na ordem de leitura. */
export function StoryText({ campaignId, story, mentions }: { campaignId: string; story: PlanStory; mentions: readonly JournalMentionDto[] }) {
    return (
        <div className="grid gap-4 md:grid-cols-2">
            {STORY_PARTS.filter((part) => story[part]).map((part) => (
                <section key={part} className={cn("min-w-0", part === "synopsis" && "md:col-span-2")}>
                    <h4 className="mb-1 text-xs font-semibold text-white/60">{STORY_PART_LABELS[part]}</h4>
                    <JournalBody campaignId={campaignId} mentions={mentions}>
                        {story[part]}
                    </JournalBody>
                </section>
            ))}
            {story.endings.length > 0 && (
                <section className="min-w-0 md:col-span-2">
                    <h4 className="mb-1 text-xs font-semibold text-white/60">Desfechos possíveis</h4>
                    <ul className="grid gap-2 sm:grid-cols-2">
                        {story.endings.map((ending) => (
                            <li key={ending.id} className="min-w-0 rounded-lg border border-white/10 p-2">
                                <p className="font-medium text-white">{ending.title}</p>
                                <JournalBody campaignId={campaignId} mentions={mentions}>
                                    {ending.text}
                                </JournalBody>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    )
}

/** Do que a campanha trata, acima da linha do tempo; começa recolhida para não empurrar o plano. */
export function StoryPanel() {
    const { content, entries } = useTimeline()
    const { campaign, editable, ask } = useTimelineActions()
    const [open, setOpen] = useState(false)
    const { story } = content
    if (!story) return null
    return (
        <section aria-label="História da campanha" className="rounded-2xl border border-white/10 bg-white/[0.03] text-sm">
            <header className="flex items-center gap-2 p-2">
                <button type="button" aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => setOpen(!open)}>
                    <ScrollText className="size-4 shrink-0 text-primary" aria-hidden /> História
                    <ChevronDown className={cn("ml-auto size-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
                </button>
                {editable && (
                    <Button size="icon" variant="ghost" aria-label="Editar a história" onClick={() => ask({ type: "story" })}>
                        <PencilLine aria-hidden />
                    </Button>
                )}
            </header>
            {open && (
                <div className="border-t border-white/10 p-4">
                    <StoryText campaignId={campaign.id} story={story} mentions={[...entries.values()]} />
                </div>
            )}
        </section>
    )
}
