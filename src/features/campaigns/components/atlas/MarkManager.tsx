"use client"

import { useState } from "react"
import { PenLine, Trash2, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { ATLAS_LIMITS, MARK_SHAPE_LABELS } from "../../atlas/constants"
import type { AtlasMarkDto } from "../../atlas/types"
import type { AtlasActions } from "../../hooks/useCampaignAtlas"
import type { JournalMemberOption } from "../../journal/types"
import { ColorField } from "./ColorField"
import { VisibilityField } from "./VisibilityField"

/** O que o mestre muda num item desenhado no mapa. Revelar o item não libera o registro do diário. */
export function MarkManager({ mark, members, actions, onRedraw, onRemoved }: { mark: AtlasMarkDto; members: readonly JournalMemberOption[]; actions: AtlasActions; onRedraw: () => void; onRemoved: () => void }) {
    const master = mark.master!
    const [label, setLabel] = useState(master.label)
    const [removing, remove] = useState(false)
    const shape = MARK_SHAPE_LABELS[mark.shape]
    const save = (changes: Parameters<AtlasActions["updateMark"]>[2]) => void actions.updateMark(mark.id, master.revision, changes)
    return (
        <section aria-label={`${shape} neste mapa`} className="space-y-3 border-t border-white/10 pt-3">
            <h4 className="text-sm font-semibold text-white">{shape} neste mapa</h4>
            {(master.missing || master.entryHidden || master.placeHidden) && (
                <p className="flex gap-2 text-xs text-amber-200">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    {master.missing ? "O registro do diário foi excluído: os jogadores não veem este item." : master.entryHidden ? "O registro do diário está oculto para quem veria este item. Libere-o no diário." : "O lugar está oculto no atlas para quem veria este item. Libere-o; se ele já saiu do atlas, coloque-o de volta antes."}
                </p>
            )}
            {!mark.entryId && (
                <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault()
                        save({ label: label.trim() })
                    }}
                >
                    <Input aria-label="Nome no mapa" value={label} maxLength={ATLAS_LIMITS.label} onChange={(event) => setLabel(event.target.value)} />
                    <Button type="submit" size="sm" variant="outline" className="h-9" disabled={actions.busy || label.trim() === master.label || (!label.trim() && (mark.shape === "label" || mark.shape === "point"))}>
                        Renomear
                    </Button>
                </form>
            )}
            <VisibilityField label="Quem vê este item" value={master.visibility} members={members} disabled={actions.busy} onChange={(visibility) => save({ visibility })} />
            <ColorField value={mark.color} disabled={actions.busy} onChange={(color) => save({ color })} />
            <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={actions.busy} onClick={onRedraw}>
                    <PenLine aria-hidden /> {mark.shape === "point" || mark.shape === "label" ? "Mover" : "Redesenhar"}
                </Button>
                <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => remove(true)}>
                    <Trash2 aria-hidden /> Tirar do mapa
                </Button>
            </div>
            <ConfirmDialog open={removing} onOpenChange={remove} title="Tirar este item do mapa?" description="O registro do diário e o lugar no atlas continuam como estão." confirmLabel="Tirar" variant="destructive" pending={actions.busy} onConfirm={() => void actions.removeMark(mark.id, master.revision).then((answer) => answer.ok && onRemoved())} />
        </section>
    )
}
