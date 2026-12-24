"use client"

import { useState } from "react"
import { BookOpenCheck, CircleCheck, Hourglass, Pencil, Plus, Timer, Trash2, Workflow, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { durationText } from "../../../arcs/calendar"
import type { TriggerKind } from "../../../arcs/constants"
import type { ClockDto } from "../../../arcs/dto"
import { moveText } from "../../../arcs/propose"
import type { Trigger } from "../../../arcs/types"
import { ClockDial } from "./ClockDial"
import { ClockEditor } from "./ClockEditor"
import { MoveDialog } from "./MoveDialog"
import { useArcs } from "./arcs-context"
import { cn } from "@/lib/utils"
import { MARKED } from "../../../hooks/useMarkedPlace"
import { markOf } from "../../../world/links"

const ICONS: Record<TriggerKind, LucideIcon> = { time: Timer, fact: BookOpenCheck, clock: Workflow }

function triggerText(trigger: Trigger, clocks: readonly ClockDto[]) {
    if (trigger.kind === "time") return `A cada ${durationText(trigger.every)}, ${moveText(trigger.step)}`
    if (trigger.kind === "fact") return `“${trigger.text}”: ${moveText(trigger.step)}`
    return `Quando “${clocks.find((clock) => clock.id === trigger.clockId)?.title ?? "relógio excluído"}” completar, ${moveText(trigger.step)}`
}

/** Um relógio: quanto falta, o que o move e o que acontece quando completa. */
export function ClockCard({ clock, showArc = true }: { clock: ClockDto; showArc?: boolean }) {
    const { data, arcs, date, editable, actions, navigation } = useArcs()
    const [open, setOpen] = useState<"edit" | "move" | "remove" | null>(null)
    const close = () => setOpen(null)
    const arc = clock.arcId ? arcs.get(clock.arcId) : undefined
    const waiting = data.proposals.filter((row) => row.clockId === clock.id).length
    return (
        <article aria-label={clock.title} data-testid="clock-card" data-mark={markOf("clock", clock.id)} className={cn(MARKED, "flex min-w-0 flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3")}>
            <div className="flex items-start gap-3">
                <ClockDial value={clock.value} segments={clock.segments} color={arc?.color} />
                <div className="min-w-0 flex-1 space-y-1">
                    <h4 className="break-words text-sm font-semibold text-white">{clock.title}</h4>
                    <p className="text-xs tabular-nums text-white/60">
                        {clock.value} de {clock.segments} segmentos
                    </p>
                    {showArc && arc && (
                        <button type="button" onClick={() => navigation.go({ arcs: "arcos", arc: arc.id })} className="flex max-w-full items-center gap-1.5 text-xs text-white/70 underline-offset-2 hover:underline">
                            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: arc.color }} />
                            <span className="truncate">{arc.title}</span>
                        </button>
                    )}
                </div>
            </div>
            {clock.completedAt !== null && (
                <p className="flex items-start gap-1.5 text-xs text-emerald-200">
                    <CircleCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Completou em {date(clock.completedAt)}
                </p>
            )}
            {clock.effect && (
                <p className="whitespace-pre-line break-words text-xs text-white/75">
                    <span className="text-white/50">Ao completar: </span>
                    {clock.effect}
                </p>
            )}
            <ul className="space-y-1 text-xs text-white/70" aria-label="O que move este relógio">
                {clock.triggers.map((trigger) => {
                    const Icon = ICONS[trigger.kind]
                    return (
                        <li key={trigger.id} className="flex items-start gap-1.5">
                            <Icon className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">{triggerText(trigger, data.clocks)}</span>
                        </li>
                    )
                })}
                {!clock.triggers.length && <li className="text-white/50">Só anda quando você o move.</li>}
                {clock.deadline !== null && (
                    <li className="flex items-start gap-1.5">
                        <Hourglass className="mt-0.5 size-3.5 shrink-0 text-amber-200" aria-hidden /> Prazo: {date(clock.deadline)}
                    </li>
                )}
            </ul>
            {waiting > 0 && (
                <button type="button" onClick={() => navigation.go({ arcs: "revisar" })} className="self-start text-xs font-medium text-amber-200 underline-offset-2 hover:underline">
                    {waiting === 1 ? "1 proposta para revisar" : `${waiting} propostas para revisar`}
                </button>
            )}
            {editable && (
                <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-white/10 pt-2">
                    <Button size="sm" variant="outline" className="mr-auto" onClick={() => setOpen("move")}>
                        <Plus aria-hidden /> Mover
                    </Button>
                    <Button size="icon" variant="ghost" aria-label={`Editar ${clock.title}`} onClick={() => setOpen("edit")}>
                        <Pencil aria-hidden />
                    </Button>
                    <Button size="icon" variant="ghost" aria-label={`Excluir ${clock.title}`} onClick={() => setOpen("remove")}>
                        <Trash2 aria-hidden />
                    </Button>
                </div>
            )}
            {open === "edit" && <ClockEditor clock={clock} onClose={close} />}
            {open === "move" && <MoveDialog clock={clock} onClose={close} />}
            <ConfirmDialog
                open={open === "remove"}
                onOpenChange={(next) => !next && close()}
                title={`Excluir o relógio “${clock.title}”?`}
                description="O histórico do que ele já andou continua, e nada muda no diário."
                confirmLabel="Excluir relógio"
                variant="destructive"
                pending={actions.pending}
                onConfirm={() => void actions.run({ method: "delete", path: `clocks/${clock.id}`, revision: clock.revision }).then(close)}
            />
        </article>
    )
}
