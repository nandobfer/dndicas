"use client"

import { Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { partTime } from "../../../format/budget"
import { CUT_KIND_LABELS, CUT_KINDS, type CutKind } from "../../../structure/constants"
import type { CutDto } from "../../../structure/dto"
import { OriginBadge, ProposalText } from "../structure/ProposalText"
import { ShowMore, useShown } from "../structure/ShowMore"

const HINTS: Record<CutKind, string> = {
    condensed: "Está na aventura, mais curto do que na fonte.",
    reserved: "Ficou de fora para caber no tempo. Dá para trazer de volta quando quiser.",
    unused: "A fonte traz e a proposta não usou, sem a IA dizer por quê.",
}
const PAGE = 20

export type CutRow = CutDto & { /** Dá para trazer de volta à aventura. */ restorable: boolean }

/** O que a fonte tem e a aventura não usa inteiro, com o motivo e a página (DND-169). Nada some sem aparecer aqui. */
export function CutsSection({ cuts, timed, editable, busy, open, onOpen, onRestore }: { cuts: readonly CutRow[]; timed: boolean; editable: boolean; busy: boolean; open: CutKind | null; onOpen: (kind: CutKind | null) => void; onRestore: (id: string) => void }) {
    const kinds = CUT_KINDS.filter((kind) => cuts.some((cut) => cut.kind === kind))
    if (!kinds.length) return null
    return (
        <section aria-label="O que ficou diferente da fonte" className="space-y-2 border-t border-white/10 pt-3">
            <div className="flex flex-wrap gap-2">
                {kinds.map((kind) => (
                    <Button key={kind} type="button" size="sm" variant={open === kind ? "default" : "outline"} aria-expanded={open === kind} onClick={() => onOpen(open === kind ? null : kind)}>
                        {CUT_KIND_LABELS[kind]} ({cuts.filter((cut) => cut.kind === kind).length})
                    </Button>
                ))}
            </div>
            {open && kinds.includes(open) && <CutList key={open} kind={open} cuts={cuts.filter((cut) => cut.kind === open)} timed={timed} editable={editable} busy={busy} onRestore={onRestore} />}
        </section>
    )
}

function CutList({ kind, cuts, timed, editable, busy, onRestore }: { kind: CutKind; cuts: readonly CutRow[]; timed: boolean; editable: boolean; busy: boolean; onRestore: (id: string) => void }) {
    const { shown, left, more } = useShown(cuts, PAGE)
    return (
        <div className="space-y-2">
            <p className="text-xs text-white/60">{HINTS[kind]}</p>
            <ul aria-label={CUT_KIND_LABELS[kind]} className="grid gap-2 lg:grid-cols-2">
                {shown.map((cut) => (
                    <li key={cut.id} className="min-w-0 space-y-2 rounded-xl border border-white/10 p-3 text-sm">
                        <div className="flex items-start gap-2">
                            <p className="min-w-0 flex-1 break-words font-medium text-white">{cut.title}</p>
                            {cut.minutes !== null && <span className="shrink-0 text-xs text-white/55">{partTime(cut.minutes, timed)}</span>}
                        </div>
                        {cut.reason && <p className="break-words text-xs text-white/70">{cut.reason}</p>}
                        {cut.segments.map((segment, i) => (
                            <div key={i} className={cn("min-w-0 space-y-1", i && "border-t border-white/10 pt-2")}>
                                <ProposalText>{segment.text}</ProposalText>
                                <OriginBadge segment={segment} />
                            </div>
                        ))}
                        {cut.restorable && editable && (
                            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Trazer de volta “${cut.title}”`} onClick={() => onRestore(cut.id)}>
                                <Undo2 aria-hidden /> Trazer de volta
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            <ShowMore left={left} onClick={more} />
        </div>
    )
}
