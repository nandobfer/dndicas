"use client"

import { useLayoutEffect, type RefObject } from "react"
import { CornerDownLeft, GitCompareArrows } from "lucide-react"
import { cn } from "@/lib/utils"
import type { GhostKind } from "../../../../divergence/compare"
import { useTimeline, type TimelineCompare } from "../timeline-context"
import { StageBadge } from "../timeline-ui"

/** O que a comparação com a história (DND-133) escreve em cima de cada item, igual no Mapa, na Linha e na Lista. */
export const GHOST_LABELS: Record<GhostKind, string> = { improvised: "Improviso", removed: "Saiu do plano", original: "Só no original" }
const GHOST_STYLES: Record<GhostKind, string> = { improvised: "border-solid border-emerald-300/70 bg-emerald-500/20 text-emerald-100", removed: "border-dashed border-emerald-300/70 text-emerald-100", original: "border-dotted border-violet-300/80 text-violet-200" }
const RETURNED = "Voltou ao previsto"
const countText = (count: number) => `${count} ${count === 1 ? "divergência" : "divergências"}`

export function GhostBadge({ kind, className }: { kind: GhostKind; className?: string }) {
    return <span className={cn("inline-flex shrink-0 items-center rounded-full border px-[0.6em] py-[0.1em] text-[0.85em] font-medium", GHOST_STYLES[kind], className)}>{GHOST_LABELS[kind]}</span>
}

/** Situação do item; a de quem não é do plano atual diz de onde ele veio. */
export function ItemStage({ id, className }: { id: string; className?: string }) {
    const { stages, compare } = useTimeline()
    const ghost = compare?.ghosts.get(id)
    return ghost ? <GhostBadge kind={ghost} className={className} /> : <StageBadge stage={stages.get(id)!} className={className} />
}

/** `folded`: o que há dentro do item não está à vista, e ele responde por tudo. */
function marksOf(compare: TimelineCompare | null, ids: readonly string[], folded: boolean) {
    const marks = ids.flatMap((id) => compare?.marks.get(id) ?? [])
    return {
        count: marks.reduce((sum, mark) => sum + (folded ? mark.inside : mark.own.length), 0),
        review: marks.some((mark) => mark.own.some((row) => row.impact === "review")),
        returned: ids.some((id) => compare?.returns.has(id)),
    }
}

/** O mesmo que as marcas, para quem ouve a tela. */
export function compareText(compare: TimelineCompare | null, ids: readonly string[], folded = false): string {
    if (!compare) return ""
    const { count, returned } = marksOf(compare, ids, folded)
    const ghost = ids.length === 1 ? compare.ghosts.get(ids[0]!) : undefined
    return [ghost && GHOST_LABELS[ghost].toLowerCase(), returned && RETURNED.toLowerCase(), count > 0 && countText(count)].flatMap((text) => (text ? [`, ${text}`] : [])).join("")
}

export function CompareMarks({ id, folded = false, badge = true }: { id: string; folded?: boolean; badge?: boolean }) {
    const { compare } = useTimeline()
    if (!compare) return null
    const ghost = compare.ghosts.get(id)
    const { count, review, returned } = marksOf(compare, [id], folded)
    return (
        <>
            {badge && ghost && <GhostBadge kind={ghost} className="normal-case tracking-normal" />}
            {returned && <CornerDownLeft className="size-[1.2em] shrink-0 text-emerald-200" role="img" aria-label={RETURNED} />}
            {count > 0 && (
                <span title={countText(count)} data-testid={`compare-count-${id}`} className={cn("inline-flex shrink-0 items-center gap-[0.25em] rounded-full border px-[0.5em] py-[0.1em] text-[0.85em] font-semibold tabular-nums", review ? "border-amber-300/60 bg-amber-500/20 text-amber-100" : "border-sky-300/50 bg-sky-500/15 text-sky-100")}>
                    <GitCompareArrows className="size-[1.1em]" aria-hidden /> {count}
                </span>
            )}
        </>
    )
}

/** Num ponto da Linha só cabe um sinal: o texto está no nome dele e na prévia. */
export function PointMarks({ items }: { items: readonly string[] }) {
    const { compare } = useTimeline()
    const { count, review, returned } = marksOf(compare, items, false)
    if (!count && !returned) return null
    return (
        <span aria-hidden className={cn("absolute -left-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full px-0.5 text-[10px] font-bold tabular-nums text-black pointer-coarse:left-1 pointer-coarse:top-1", !count ? "bg-emerald-200" : review ? "bg-amber-300" : "bg-sky-300")}>
            {count || <CornerDownLeft className="size-3" />}
        </span>
    )
}

const DRAW_MS = 900
/** O caminho que a história abriu se desenha uma vez, do começo ao fim. Com movimento reduzido, já aparece inteiro. */
export function useDraw(ref: RefObject<SVGGraphicsElement | null>, key: string | null) {
    const drawn = useTimeline().compare?.drawn
    useLayoutEffect(() => {
        if (!key || !drawn || drawn.has(key)) return
        drawn.add(key)
        const path = ref.current instanceof SVGPathElement ? ref.current : ref.current?.querySelector("path")
        if (!path?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
        // O traço não acompanha o zoom do mapa, então o comprimento é o da tela.
        const length = Math.ceil(path.getTotalLength() * (path.getScreenCTM()?.a ?? 1))
        const strokeDasharray = `${length} ${length}`
        const animation = path.animate([{ strokeDasharray, strokeDashoffset: length }, { strokeDasharray, strokeDashoffset: 0 }], { duration: DRAW_MS, easing: "ease-out" })
        return () => {
            if (animation.playState !== "finished") drawn.delete(key)
            animation.cancel()
        }
    }, [ref, key, drawn])
}
