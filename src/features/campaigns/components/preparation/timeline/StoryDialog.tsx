"use client"

import { useState } from "react"
import { Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { randomId } from "@/lib/random-id"
import { PLAN_LIMITS } from "../../../plan/constants"
import type { PlanStory } from "../../../plan/schema"
import { EMPTY_STORY, STORY_PART_LABELS, STORY_PARTS, storyOrNull, storyTexts } from "../../../plan/story"
import { JournalMarkdownEditor } from "../../journal/editor/JournalMarkdownEditor"
import { useTimeline, useTimelineActions } from "./timeline-context"
import { useUpdateHold } from "@/features/desktop/update-activity"

/** História da campanha (DND-128). Num conflito, o que o mestre escreveu continua aqui. */
export function StoryDialog({ onClose }: { onClose: () => void }) {
    const { content, entries } = useTimeline()
    const { campaign, run, revision } = useTimelineActions()
    const [initial] = useState(content.story ?? EMPTY_STORY)
    const [story, setStory] = useState<PlanStory>(initial)
    const [seen, setSeen] = useState<number | null>(revision)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [discard, setDiscard] = useState(false)
    const [mentions] = useState(() => [...entries.values()])
    const changed = JSON.stringify(story) !== JSON.stringify(initial)
    useUpdateHold("preparation", changed)
    const close = () => (changed ? setDiscard(true) : onClose())
    const ending = (id: string, change: Partial<PlanStory["endings"][number]>) => setStory((now) => ({ ...now, endings: now.endings.map((item) => (item.id === id ? { ...item, ...change } : item)) }))
    const save = async () => {
        if (story.endings.some((item) => !item.title.trim())) return setError("Dê um título a cada desfecho.")
        if (storyTexts(story).some((text) => text.length > PLAN_LIMITS.story)) return setError(`Cada parte aceita até ${PLAN_LIMITS.story.toLocaleString("pt-BR")} caracteres.`)
        setSaving(true)
        setError(null)
        const result = await run([{ type: "set-story", story: storyOrNull(story) }], seen ?? undefined)
        setSaving(false)
        if (result === "saved") return onClose()
        if (result !== "conflict") return
        setSeen(null)
        setError("O plano mudou enquanto você escrevia. Seu texto continua aqui: confira e salve de novo.")
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="xl" className="max-h-[90dvh] overflow-auto" data-testid="timeline-story-editor">
                <GlassModalHeader>
                    <GlassModalTitle>História da campanha</GlassModalTitle>
                    <GlassModalDescription>Do que a campanha trata e para onde pode ir. Só você vê.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    {STORY_PARTS.map((part) => (
                        <JournalMarkdownEditor key={part} campaignId={campaign.id} id={`story-${part}`} label={STORY_PART_LABELS[part]} value={story[part]} maxLength={PLAN_LIMITS.story} mentions={mentions} compact onChange={(text) => setStory((now) => ({ ...now, [part]: text }))} />
                    ))}
                    <section aria-label="Desfechos possíveis" className="space-y-3">
                        <h4 className="text-sm font-semibold text-white">Desfechos possíveis</h4>
                        {story.endings.map((item, index) => (
                            <div key={item.id} className="space-y-2 rounded-xl border border-white/10 p-3">
                                <div className="flex items-center gap-2">
                                    <Input value={item.title} maxLength={PLAN_LIMITS.title} aria-label={`Título do desfecho ${index + 1}`} placeholder="O rei cai…" onChange={(event) => ending(item.id, { title: event.target.value })} />
                                    <Button type="button" size="icon" variant="ghost" aria-label={`Remover o desfecho ${index + 1}`} onClick={() => setStory((now) => ({ ...now, endings: now.endings.filter((other) => other.id !== item.id) }))}>
                                        <Trash2 aria-hidden />
                                    </Button>
                                </div>
                                <JournalMarkdownEditor campaignId={campaign.id} id={`story-ending-${item.id}`} label="O que acontece" value={item.text} maxLength={PLAN_LIMITS.story} mentions={mentions} compact onChange={(text) => ending(item.id, { text })} />
                            </div>
                        ))}
                        {story.endings.length < PLAN_LIMITS.endings && (
                            <Button type="button" size="sm" variant="outline" onClick={() => setStory((now) => ({ ...now, endings: [...now.endings, { id: randomId(), title: "", text: "" }] }))}>
                                <Plus aria-hidden /> Desfecho
                            </Button>
                        )}
                    </section>
                </div>
                {error && (
                    <p role="alert" className="mt-3 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                        {error}
                    </p>
                )}
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={close} disabled={saving}>
                        Cancelar
                    </Button>
                    <Button onClick={() => void save()} disabled={saving || !changed}>
                        {saving && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Salvar história
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
            <ConfirmDialog open={discard} onOpenChange={setDiscard} title="Descartar alterações?" description="O que você mudou na história será perdido." confirmLabel="Descartar" variant="destructive" onConfirm={onClose} />
        </GlassModal>
    )
}
