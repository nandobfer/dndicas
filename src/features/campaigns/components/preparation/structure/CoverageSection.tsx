"use client"

import { useState } from "react"
import { ChevronDown, Link2, Plus, Unlink, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { STRUCTURE_KIND_LABELS } from "../../../structure/constants"
import type { MissingDto, StructureItemDto } from "../../../structure/dto"
import { plainText } from "../../../structure/view"
import { OpenTitle } from "./OpenTitle"
import { Segments } from "./ProposalText"
import { ShowMore, useShown } from "./ShowMore"
import { useStructure } from "./structure-context"

/** Quem os materiais citam pelo nome e a proposta não usou (DND-161), com o que foi lido. Incluir não chama a IA. */
export function MissingSection() {
    const { run } = useStructure()
    const { shown, left, more } = useShown(run.missing, 20)
    if (!run.missing.length) return null
    return (
        <section aria-label="Lido e não usado" className="space-y-3 rounded-2xl border border-amber-400/25 bg-white/[0.03] p-4">
            <h4 className="font-semibold text-white">
                Lido e não usado <span className="font-normal text-white/50">({run.missing.length})</span>
            </h4>
            <p className="text-xs text-white/60">Os materiais falam destes nomes, mas a proposta não. Inclua para criar a ficha com o que foi lido, ou dispense.</p>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] items-start gap-3">
                {shown.map((row) => (
                    <Missing key={row.id} row={row} />
                ))}
            </ul>
            <ShowMore left={left} onClick={more} />
        </section>
    )
}

function Missing({ row }: { row: MissingDto }) {
    const { editable, running, actions } = useStructure()
    const [open, setOpen] = useState(false)
    const disabled = actions.busy || running
    return (
        <li aria-label={row.name} className="min-w-0 space-y-2 rounded-xl border border-white/10 p-3 text-sm">
            <p className="break-words font-semibold text-white">
                {row.name} <span className="text-xs font-normal text-white/50">{STRUCTURE_KIND_LABELS[row.kind]}</span>
            </p>
            {open ? row.segments.length > 0 && <Segments segments={row.segments} /> : <p className="line-clamp-3 break-words text-xs text-white/65">{plainText(row.segments.length ? row.segments : row.unchecked)}</p>}
            {row.unchecked.length > 0 && <p className="text-xs text-amber-200/90">{row.segments.length ? "Parte do que foi lido não foi confirmada pela fonte e não entra na ficha." : "A fonte não confirmou o que foi lido: confira a página antes de usar."}</p>}
            {open && row.unchecked.length > 0 && (
                <div role="group" aria-label="Não confirmado pela fonte">
                    <Segments segments={row.unchecked} />
                </div>
            )}
            {row.segments.length + row.unchecked.length > 0 && (
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 rounded text-xs font-medium text-white/80 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-8">
                    <ChevronDown className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden /> {open ? "Recolher" : "Ver o que foi lido e a fonte"}
                </button>
            )}
            {editable && (
                <div className="flex flex-wrap gap-2">
                    {row.segments.length > 0 && (
                        <Button size="sm" variant="outline" disabled={disabled} onClick={() => void actions.command({ type: "include", id: row.id })}>
                            <Plus aria-hidden /> Incluir na proposta
                        </Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void actions.command({ type: "dismiss", id: row.id })}>
                        <X aria-hidden /> Dispensar
                    </Button>
                </div>
            )}
        </li>
    )
}

/** Fichas que a IA não teve certeza se são a mesma coisa. */
export function DoubtsSection() {
    const { run, items, editable, running, actions } = useStructure()
    const { shown, left, more } = useShown(run.doubts, 20)
    if (!run.doubts.length) return null
    const side = (item: StructureItemDto | undefined) =>
        item && (
            <div className="min-w-0 space-y-1 rounded-lg border border-white/10 p-2 text-sm">
                <OpenTitle item={item} /> <span className="text-xs text-white/50">{STRUCTURE_KIND_LABELS[item.kind]}</span>
                <p className="line-clamp-3 break-words text-xs text-white/65">{plainText(item.content.segments)}</p>
            </div>
        )
    return (
        <section aria-label="Podem ser a mesma coisa" className="space-y-3 rounded-2xl border border-amber-400/25 bg-white/[0.03] p-4">
            <h4 className="font-semibold text-white">
                Podem ser a mesma coisa <span className="font-normal text-white/50">({run.doubts.length})</span>
            </h4>
            <ul className="space-y-3">
                {shown.map((row) => (
                    <li key={row.id} className="space-y-2 rounded-xl border border-white/10 p-3">
                        {row.reason && <p className="break-words text-xs text-white/60">{row.reason}</p>}
                        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-2">
                            {side(items.get(row.a))}
                            {side(items.get(row.b))}
                        </div>
                        {editable && (
                            <div className="flex flex-wrap gap-2">
                                <Button size="sm" variant="outline" disabled={actions.busy || running} onClick={() => void actions.command({ type: "identity", id: row.id, same: true })}>
                                    <Link2 aria-hidden /> É a mesma: juntar
                                </Button>
                                <Button size="sm" variant="ghost" disabled={actions.busy || running} onClick={() => void actions.command({ type: "identity", id: row.id, same: false })}>
                                    <Unlink aria-hidden /> São diferentes
                                </Button>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            <ShowMore left={left} onClick={more} />
        </section>
    )
}
