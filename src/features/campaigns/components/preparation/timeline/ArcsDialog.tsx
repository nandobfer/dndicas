"use client"

import { useState } from "react"
import { ArrowUpRight, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { GlassColorPicker } from "@/components/ui/glass-color-picker"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { rarityColors } from "@/lib/config/colors"
import { randomId } from "@/lib/random-id"
import { PLAN_LIMITS } from "../../../plan/constants"
import type { PlanArc } from "../../../plan/schema"
import { useTimeline, useTimelineActions } from "./timeline-context"

const COLORS = Object.values(rarityColors)

/** Arcos atravessam capítulos: é por eles que o plano se lê de longe. */
export function ArcsDialog({ onClose }: { onClose: () => void }) {
    const { content } = useTimeline()
    const { run } = useTimelineActions()
    const [title, setTitle] = useState("")
    const [removing, setRemoving] = useState<PlanArc | null>(null)
    const add = () => {
        const name = title.trim()
        if (!name) return
        void run([{ type: "arc-add", arc: { id: randomId(), title: name, color: COLORS[content.arcs.length % COLORS.length]!, summary: "" } }]).then((result) => result === "saved" && setTitle(""))
    }
    const count = (id: string) => content.nodes.filter((node) => node.arcIds.includes(id)).length
    return (
        <GlassModal open onOpenChange={(next) => !next && onClose()}>
            <GlassModalContent size="md">
                <GlassModalHeader>
                    <GlassModalTitle>Arcos da campanha</GlassModalTitle>
                    <GlassModalDescription>Um arco reúne capítulos, sessões e marcos da mesma trama. No mapa, ele aparece como uma faixa sobre os capítulos.</GlassModalDescription>
                </GlassModalHeader>
                <ul className="mt-4 space-y-2" aria-label="Arcos">
                    {content.arcs.map((arc) => (
                        <ArcRow key={`${arc.id}:${arc.title}`} arc={arc} count={count(arc.id)} onRemove={() => setRemoving(arc)} />
                    ))}
                </ul>
                <form
                    className="mt-4 flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        add()
                    }}
                >
                    <Input value={title} maxLength={PLAN_LIMITS.title} aria-label="Nome do arco novo" placeholder="A queda do barão…" onChange={(event) => setTitle(event.target.value)} />
                    <Button type="submit" disabled={!title.trim() || content.arcs.length >= PLAN_LIMITS.arcs}>
                        <Plus aria-hidden /> Criar arco
                    </Button>
                </form>
                {removing && (
                    <ConfirmDialog
                        open
                        onOpenChange={(next) => !next && setRemoving(null)}
                        title={`Excluir o arco “${removing.title}”?`}
                        description={`Os ${count(removing.id)} itens dele continuam no plano, só deixam de fazer parte do arco.`}
                        confirmLabel="Excluir arco"
                        variant="destructive"
                        onConfirm={() => {
                            void run([{ type: "arc-remove", id: removing.id }])
                            setRemoving(null)
                        }}
                    />
                )}
            </GlassModalContent>
        </GlassModal>
    )
}

function ArcRow({ arc, count, onRemove }: { arc: PlanArc; count: number; onRemove: () => void }) {
    const { run, openArc } = useTimelineActions()
    const [title, setTitle] = useState(arc.title)
    const save = () => {
        const name = title.trim()
        if (!name) setTitle(arc.title)
        else if (name !== arc.title) void run([{ type: "arc-update", arc: { ...arc, title: name } }])
    }
    return (
        <li className="flex items-center gap-2">
            <GlassColorPicker value={arc.color} onChange={(color) => void run([{ type: "arc-update", arc: { ...arc, color } }])} />
            <Input
                value={title}
                maxLength={PLAN_LIMITS.title}
                aria-label={`Nome do arco ${arc.title}`}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={save}
                onKeyDown={(event) => {
                    if (event.key === "Enter") save()
                }}
            />
            <span className="shrink-0 text-xs tabular-nums text-white/50">
                {count} {count === 1 ? "item" : "itens"}
            </span>
            {openArc && (
                <Button type="button" size="icon" variant="ghost" aria-label={`Abrir o arco ${arc.title}`} onClick={() => openArc(arc.id)}>
                    <ArrowUpRight aria-hidden />
                </Button>
            )}
            <Button type="button" size="icon" variant="ghost" aria-label={`Excluir o arco ${arc.title}`} onClick={onRemove}>
                <Trash2 aria-hidden />
            </Button>
        </li>
    )
}
