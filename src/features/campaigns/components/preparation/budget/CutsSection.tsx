"use client"

import { Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { partTime } from "../../../format/budget"
import { nameKey } from "../../../journal/aliases"
import { CUT_KIND_LABELS, CUT_KINDS, type CutKind } from "../../../structure/constants"
import type { CutDto, StructureDto } from "../../../structure/dto"
import { OriginBadge, ProposalText, sourceNames } from "../structure/ProposalText"
import { ShowMore, useShown } from "../structure/ShowMore"
import { useProposalText } from "../structure/structure-context"

const HINTS: Record<CutKind, string> = {
    condensed: "Está na aventura, mais curto do que na fonte.",
    reserved: "Ficou de fora para caber no tempo. Dá para trazer de volta quando quiser.",
    unused: "A fonte traz e a proposta não usou, sem a IA dizer por quê.",
}
const PAGE = 20
const EXCERPT = 80

/** De onde o corte veio e como ele começa, sem links nem marcas. */
function detailOf({ segments }: CutRow, sources: StructureDto["sources"]): string {
    const source = segments.flatMap((segment) => segment.sources)[0]
    const { title, label } = source ? sourceNames(sources, source) : { title: undefined, label: "" }
    const text = (segments[0]?.text ?? "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_#>`]/g, "").replace(/\s+/g, " ").trim()
    return [source && `${title ?? "Material excluído"}, ${label}`, text && `“${text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text}”`].filter(Boolean).join(": ")
}

/** Como o leitor de tela chama cada corte: só o nome ou, entre homônimos, também a origem e o trecho. */
function spokenNames(cuts: readonly CutRow[], sources: StructureDto["sources"]): Map<string, string> {
    return new Map(
        cuts.map((cut) => {
            const group = cuts.filter((other) => nameKey(other.title) === nameKey(cut.title))
            if (group.length === 1) return [cut.id, `“${cut.title}”`]
            const detail = detailOf(cut, sources)
            const repeated = !detail || group.some((other) => other !== cut && detailOf(other, sources) === detail)
            return [cut.id, [`“${cut.title}”`, detail, repeated && `${group.indexOf(cut) + 1} de ${group.length}`].filter(Boolean).join(", ")]
        }),
    )
}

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
    const { sources } = useProposalText()
    const names = spokenNames(cuts, sources)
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
                            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Trazer de volta ${names.get(cut.id)}`} onClick={() => onRestore(cut.id)}>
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
