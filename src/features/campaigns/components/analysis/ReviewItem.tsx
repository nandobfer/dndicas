"use client"

import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { GlassCard } from "@/components/ui/glass-card"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { analysisSections, recapSections } from "../../analysis/constants"
import type { AnalysisContent, AnalysisItem, SessionAnalysis } from "../../analysis/types"
import { nameOf } from "../../analysis/review-groups"
import type { useAnalysisReview } from "../../hooks/useSessionAnalysis"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_VISIBILITY_LABELS } from "../../journal/constants"
import type { Campaign } from "../../types"
import { EvidenceQuotes, ItemBadges } from "./AnalysisSections"
import { HappenedAction } from "./OutsideStory"
import { PlanActions, PlanCompare, PlanForm } from "./PlanReview"
import { ProposalActions, ProposalCompare, ProposalForm } from "./ProposalReview"
import { StateCompare, stateFieldLabel } from "./StateReview"

export type Review = ReturnType<typeof useAnalysisReview>
type Field = "title" | "about" | "text" | "reason"
const fieldLabels: Record<Field, string> = { title: "Título", about: "Sobre quem", text: "Texto", reason: "Motivo" }
const limits: Record<Field, number> = { title: 140, about: 140, text: 6000, reason: 500 }
/** O que o mestre corrige em cada item; o feito calculado com os dados da mesa não se edita. */
export function editableFields(item: AnalysisItem): Field[] {
    if (item.group === "recap") return item.section === "summary" ? ["title", "text"] : ["text"]
    if (item.group === "analysis") return ["about", "text"]
    if (item.group === "highlight") return ["title", "text"]
    if (item.group === "state") return ["text"]
    return item.group === "feat" && item.section === "narrative" ? ["title", "reason"] : []
}
const sectionLabels: Record<string, string> = { ...recapSections, ...analysisSections, objective: "Calculado com os dados da mesa", narrative: "Sugerido pela IA" }

export function ReviewItem({ c, analysis: a, item, label, editable, review, picked, onPick, onShare, onCorrect }: { /** Ausente: o item não entra na aprovação em conjunto. */ onPick?: (on: boolean) => void; c: Campaign; analysis: SessionAnalysis; item: AnalysisItem; label: string; editable: boolean; review: Review; picked: boolean; onShare: () => void; onCorrect: () => void }) {
    const [editing, setEditing] = useState(false)
    const [withdrawing, setWithdrawing] = useState(false)
    const { status, revision, visibility, machine, written } = item.review!
    const { proposal, plan, state } = item
    const outside = item.group === "outside"
    const name = nameOf(item)
    const section = state ? stateFieldLabel(item.section) : proposal ? JOURNAL_ENTRY_KIND_LABELS[proposal.current?.kind ?? proposal.kind] : sectionLabels[item.section]
    const one = { item: item.id, revision }
    const many = { items: [{ id: item.id, revision }] }
    const canEdit = proposal || plan || state ? status === "pending" : status !== "rejected" && editableFields(item).length > 0
    const close = () => setEditing(false)
    return (
        <GlassCard className="space-y-3 p-4" data-testid={`review-item-${item.id}`}>
            <header className="flex flex-wrap items-center gap-2">
                {editable && onPick && <Checkbox checked={picked} onCheckedChange={onPick} aria-label={`Selecionar: ${name}`} />}
                <span className="text-xs text-muted-foreground">
                    {label}
                    {section && ` · ${section}`}
                </span>
                <ItemBadges item={item} />
                {/* A entrada que já existe mantém no diário quem a vê. */}
                <span className="ml-auto text-xs text-muted-foreground">{outside || plan ? "" : state ? "Grupo todo" : proposal?.current ? `No diário: ${JOURNAL_VISIBILITY_LABELS[proposal.current.visibility]}` : `${JOURNAL_VISIBILITY_LABELS[visibility.mode]}${visibility.mode === "members" ? ` (${visibility.memberIds.length})` : ""}`}</span>
            </header>
            {editing && proposal ? (
                <ProposalForm c={c} analysis={a} proposal={proposal} pending={review.pending} onCancel={close} onSave={(content) => review.send({ kind: "edit-proposal", ...one, content }, close)} />
            ) : editing && plan ? (
                <PlanForm item={item} plan={plan} pending={review.pending} onCancel={close} onSave={(content) => review.send({ kind: "edit-plan", ...one, content }, close)} />
            ) : editing ? (
                <TextForm item={item} pending={review.pending} onCancel={close} onSave={(content) => review.send({ kind: "edit", ...one, content }, close)} />
            ) : (
                <>
                    {written && status === "pending" && <p className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/70">Em correção: a campanha continua como estava até você aprovar de novo.</p>}
                    {proposal ? <ProposalCompare proposal={proposal} status={status} /> : plan ? <PlanCompare item={item} plan={plan} /> : state ? <StateCompare item={item} state={state} /> : <Text content={item.content} />}
                    {machine && !proposal && !plan && (
                        <details className="text-xs text-muted-foreground">
                            <summary className="cursor-pointer">Texto original da IA</summary>
                            <Text content={machine} />
                        </details>
                    )}
                    <EvidenceQuotes item={item} startedAt={a.startedAt} />
                </>
            )}
            {editable && !editing && outside && <HappenedAction item={item} review={review} />}
            {editable && !editing && !outside && (
                <footer className="flex flex-wrap gap-2">
                    {status === "pending" && !state && (proposal ? <ProposalActions item={item} proposal={proposal} review={review} /> : plan ? <PlanActions c={c} item={item} plan={plan} review={review} /> : <Button size="sm" disabled={review.pending} onClick={() => review.send({ kind: "approve", ...many })}>Aprovar</Button>)}
                    {status === "pending" && !written && (
                        <Button size="sm" variant="outline" disabled={review.pending} onClick={() => review.send({ kind: "reject", ...many })}>
                            Rejeitar
                        </Button>
                    )}
                    {status !== "pending" && (
                        <Button size="sm" variant="outline" disabled={review.pending} onClick={() => {
                            if (written) onCorrect()
                            review.send({ kind: "reopen", ...many }, () => setEditing(!!written))
                        }}>
                            {written ? "Corrigir" : "Reabrir"}
                        </Button>
                    )}
                    {written && (
                        <Button size="sm" variant="ghost" disabled={review.pending} onClick={() => setWithdrawing(true)}>
                            Isto não aconteceu
                        </Button>
                    )}
                    {canEdit && (
                        <Button size="sm" variant="ghost" disabled={review.pending} onClick={() => setEditing(true)}>
                            Editar
                        </Button>
                    )}
                    {canEdit && machine && (
                        <Button size="sm" variant="ghost" disabled={review.pending} onClick={() => review.send({ kind: "restore", ...one })}>
                            Desfazer minhas edições
                        </Button>
                    )}
                    {!proposal?.current && !state && !plan && (
                        <Button size="sm" variant="ghost" disabled={review.pending} onClick={onShare}>
                            Quem vê
                        </Button>
                    )}
                </footer>
            )}
            <ConfirmDialog
                open={withdrawing}
                onOpenChange={setWithdrawing}
                title="Isto não aconteceu?"
                description="Sai da campanha só o que este item acrescentou. O que você escreveu depois fica, e o histórico guarda como estava."
                confirmLabel="Retirar"
                variant="destructive"
                pending={review.pending}
                onConfirm={() => {
                    setWithdrawing(false)
                    review.send({ kind: "withdraw", ...one })
                }}
            />
        </GlassCard>
    )
}

function Text({ content }: { content: AnalysisContent }) {
    const members = (content.members ?? []).map((m) => m.name).join(", ")
    const text = content.text ?? content.reason ?? content.criterion
    return (
        <div className="space-y-1">
            {(content.title ?? content.about) && <h4 className="text-sm font-semibold">{content.title ?? content.about}</h4>}
            {members && <p className="text-sm">{members}</p>}
            {text && <JournalText>{text}</JournalText>}
        </div>
    )
}

function TextForm({ item, pending, onSave, onCancel }: { item: AnalysisItem; pending: boolean; onSave: (content: Partial<Record<Field, string>>) => void; onCancel: () => void }) {
    const id = useId()
    const fields = editableFields(item)
    const [form, setForm] = useState<Partial<Record<Field, string>>>(() => Object.fromEntries(fields.map((field) => [field, item.content[field] ?? ""])))
    const incomplete = fields.some((field) => field !== "about" && !form[field]?.trim())
    return (
        <form
            className="space-y-3"
            onSubmit={(e) => {
                e.preventDefault()
                onSave(form)
            }}
        >
            {fields.map((field) => {
                const props = { id: `${id}-${field}`, value: form[field] ?? "", maxLength: limits[field], onChange: (e: { target: { value: string } }) => setForm({ ...form, [field]: e.target.value }) }
                return (
                    <div key={field} className="space-y-1">
                        <label className="text-sm" htmlFor={props.id}>
                            {fieldLabels[field]}
                        </label>
                        {field === "text" ? <Textarea rows={6} {...props} /> : <Input {...props} />}
                    </div>
                )
            })}
            <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={pending || incomplete}>
                    Salvar edição
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}
