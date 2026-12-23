"use client"

import { Check, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { CHAPTER_LIMITS } from "../../../chapters/constants"
import { canPrepare } from "../../../chapters/view"
import { plural } from "../materials/materials-ui"
import { useTimeline, useTimelineChapters } from "../timeline/timeline-context"

/** No cartão de um capítulo, enquanto o mestre escolhe quais preparar. Em `em`: acompanha o texto em volta. */
export function PickMark({ id, className }: { id: string; className?: string }) {
    const { tree, facts } = useTimeline()
    const picking = useTimelineChapters()?.picking
    if (!picking || !canPrepare(tree.byId.get(id), facts)) return null
    const picked = picking.has(id)
    return (
        <span aria-hidden data-picked={picked} className={cn("inline-grid size-[1.4em] shrink-0 place-items-center rounded-[0.3em] border align-middle", picked ? "border-primary bg-primary text-primary-foreground" : "border-white/60 bg-black/40", className)}>
            {picked && <Check className="size-[1.1em]" />}
        </span>
    )
}

/** Escolha em lote: enquanto está aberta, clicar num capítulo o marca em vez de abri-lo. */
export function PickBar({ onCancel }: { onCancel: () => void }) {
    const chapters = useTimelineChapters()
    if (!chapters?.picking) return null
    const ids = [...chapters.picking]
    return (
        <section aria-label="Escolher capítulos para preparar" className="sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] z-30 flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-zinc-950/95 px-3 py-2 text-sm text-white">
            <p role="status" className="min-w-0 flex-1 basis-52">
                {ids.length ? `${plural(ids.length, ["capítulo escolhido", "capítulos escolhidos"])} de até ${CHAPTER_LIMITS.batch}.` : "Clique nos capítulos que você quer preparar."}
            </p>
            <Button size="sm" variant="ghost" onClick={onCancel}>
                Cancelar
            </Button>
            <Button size="sm" disabled={!ids.length} onClick={() => chapters.prepare(ids)}>
                <Sparkles aria-hidden /> Continuar
            </Button>
        </section>
    )
}
