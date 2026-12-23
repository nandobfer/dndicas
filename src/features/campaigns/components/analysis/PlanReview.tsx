"use client"

import { useId, useState } from "react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { planOutcomes, type PlanOutcome } from "../../analysis/plan-review"
import type { AnalysisItem } from "../../analysis/types"
import { PLAN_KIND_LABELS } from "../../plan/constants"
import type { Campaign } from "../../types"
import { EntryPicker, type PickedEntry } from "../journal/EntryPicker"
import type { Review } from "./ReviewItem"

type Plan = NonNullable<AnalysisItem["plan"]>
const OUTCOMES = Object.keys(planOutcomes) as PlanOutcome[]
const effects: Record<PlanOutcome, string> = {
    happened: "Ao aprovar, a linha do tempo mostra este item como vivido.",
    postponed: "Fica só na partida: o plano não muda.",
    skipped: "Fica só na partida: o plano não muda.",
    improvised: "Não estava no plano. Fica só na partida.",
    unknown: "Nenhuma fonte fala disto. Não quer dizer que não aconteceu.",
}

/** "Planejado × Aconteceu" de um item do roteiro. */
export function PlanCompare({ item, plan }: { item: AnalysisItem; plan: Plan }) {
    return (
        <div className="grid gap-3 text-sm md:grid-cols-2">
            <section aria-label="Planejado" className="space-y-1 rounded-lg border border-white/10 p-3">
                <h5 className="text-xs font-semibold text-muted-foreground">Planejado</h5>
                <p className="font-semibold">{plan.nodeId ? item.content.title : "Não estava no plano"}</p>
                {plan.kind && <p className="text-xs text-muted-foreground">{PLAN_KIND_LABELS[plan.kind]}</p>}
            </section>
            <section aria-label="Na sessão" className="space-y-1 rounded-lg border border-white/10 p-3">
                <h5 className="text-xs font-semibold text-muted-foreground">Na sessão</h5>
                <p className="font-semibold">
                    {plan.nodeId ? planOutcomes[plan.outcome] : item.content.title}
                    {plan.marked && <span className="text-xs font-normal text-muted-foreground"> · marcado no Escudo</span>}
                </p>
                {item.content.text && <JournalText>{item.content.text}</JournalText>}
                <p className="text-xs text-muted-foreground">{effects[plan.outcome]}</p>
            </section>
        </div>
    )
}

const OTHER = "other"
/** "Aconteceu" se liga à entrada que conta o que houve; os demais resultados só ficam na partida. */
export function PlanActions({ c, item, plan, review }: { c: Campaign; item: AnalysisItem; plan: Plan; review: Review }) {
    const [open, setOpen] = useState(false)
    const [choice, setChoice] = useState(plan.entryId ?? plan.suggestions[0]?.entryId ?? "new")
    const [other, setOther] = useState<PickedEntry | null>(null)
    const apply = (entry: string) => review.send({ kind: "apply-plan", item: item.id, revision: item.review!.revision, entry }, () => setOpen(false))
    const known = new Set(plan.suggestions.map((s) => s.entryId))
    const entry = choice === OTHER ? other?.id : choice
    return (
        <>
            <Button size="sm" disabled={review.pending} onClick={() => (plan.outcome === "happened" ? setOpen(true) : apply("none"))}>
                {plan.outcome === "unknown" ? "Conferido" : "Aprovar"}
            </Button>
            <ConfirmDialog open={open} onOpenChange={setOpen} title={`“${item.content.title}” aconteceu`} description={effects.happened} confirmLabel="Aprovar" pending={review.pending} onConfirm={() => entry && apply(entry)}>
                <div className="space-y-2 text-sm">
                    <span>Qual entrada do diário conta isto?</span>
                    <Select value={choice} onValueChange={setChoice}>
                        <SelectTrigger aria-label="Entrada do diário">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {plan.entryId && !known.has(plan.entryId) && <SelectItem value={plan.entryId}>A entrada já ligada</SelectItem>}
                            {plan.suggestions.map((s) => (
                                <SelectItem key={s.entryId} value={s.entryId}>
                                    {s.title}
                                </SelectItem>
                            ))}
                            <SelectItem value="new">Criar uma entrada nova</SelectItem>
                            <SelectItem value={OTHER}>Escolher outra entrada</SelectItem>
                            <SelectItem value="none">Nenhuma: só registrar na partida</SelectItem>
                        </SelectContent>
                    </Select>
                    {choice === OTHER && <EntryPicker campaignId={c.id} value={other} onChange={setOther} />}
                    {choice === OTHER && !other && <p className="text-xs text-muted-foreground">Busque e escolha a entrada para continuar.</p>}
                    {choice === "none" && <p className="text-xs text-muted-foreground">Sem uma entrada, a linha do tempo não mostra este item como vivido.</p>}
                </div>
            </ConfirmDialog>
        </>
    )
}

export function PlanForm({ item, plan, pending, onSave, onCancel }: { item: AnalysisItem; plan: Plan; pending: boolean; onSave: (content: { title: string; text: string; outcome: PlanOutcome }) => void; onCancel: () => void }) {
    const id = useId()
    const [form, setForm] = useState({ title: item.content.title ?? "", text: item.content.text ?? "", outcome: plan.outcome })
    return (
        <form
            className="space-y-3 text-sm"
            onSubmit={(e) => {
                e.preventDefault()
                onSave(form)
            }}
        >
            {plan.nodeId && (
                <div role="group" aria-label="O que houve">
                    <GlassSelector className="max-w-full flex-wrap" size="sm" layoutId={`${id}-outcome`} options={OUTCOMES.filter((value) => value !== "improvised").map((value) => ({ value, label: planOutcomes[value] }))} value={form.outcome} onChange={(value) => setForm({ ...form, outcome: value as PlanOutcome })} />
                </div>
            )}
            <div className="space-y-1">
                <label htmlFor={`${id}-title`}>Título</label>
                <Input id={`${id}-title`} value={form.title} maxLength={140} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="space-y-1">
                <label htmlFor={`${id}-text`}>O que aconteceu</label>
                <Textarea id={`${id}-text`} rows={5} value={form.text} maxLength={6000} onChange={(e) => setForm({ ...form, text: e.target.value })} />
            </div>
            <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={pending || !form.title.trim()}>
                    Salvar edição
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}
