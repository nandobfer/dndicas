"use client"

import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { GlassCard } from "@/components/ui/glass-card"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { analysisSections, recapSections } from "../../analysis/constants"
import type { AnalysisContent, AnalysisItem, SessionAnalysis } from "../../analysis/types"
import type { useAnalysisReview } from "../../hooks/useSessionAnalysis"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_VISIBILITY_LABELS } from "../../journal/constants"
import type { Campaign } from "../../types"
import { EvidenceList, ItemBadges } from "./AnalysisSections"
import { ProposalActions, ProposalCompare, ProposalForm } from "./ProposalReview"

export type Review = ReturnType<typeof useAnalysisReview>
type Field = "title" | "about" | "text" | "reason"
const fieldLabels: Record<Field, string> = { title: "Título", about: "Sobre quem", text: "Texto", reason: "Motivo" }
const limits: Record<Field, number> = { title: 140, about: 140, text: 6000, reason: 500 }
/** O que o mestre corrige em cada item; o feito calculado com os dados da mesa não se edita. */
export function editableFields(item: AnalysisItem): Field[] {
    if (item.group === "recap") return item.section === "summary" ? ["title", "text"] : ["text"]
    if (item.group === "analysis") return ["about", "text"]
    if (item.group === "highlight") return ["title", "text"]
    return item.group === "feat" && item.section === "narrative" ? ["title", "reason"] : []
}
const sectionLabels: Record<string, string> = { ...recapSections, ...analysisSections, objective: "Calculado com os dados da mesa", narrative: "Sugerido pela IA" }

export function ReviewItem({ c, analysis: a, item, label, editable, review, picked, onPick, onShare }: { c: Campaign; analysis: SessionAnalysis; item: AnalysisItem; label: string; editable: boolean; review: Review; picked: boolean; onPick: (on: boolean) => void; onShare: () => void }) {
    const [editing, setEditing] = useState(false)
    const { status, revision, visibility, machine } = item.review!
    const proposal = item.proposal
    const name = proposal?.title ?? item.content.title ?? item.content.about ?? item.content.text?.slice(0, 60) ?? label
    const section = proposal ? JOURNAL_ENTRY_KIND_LABELS[proposal.current?.kind ?? proposal.kind] : sectionLabels[item.section]
    const one = { item: item.id, revision }
    const many = { items: [{ id: item.id, revision }] }
    const canEdit = proposal ? status === "pending" : status !== "rejected" && editableFields(item).length > 0
    const close = () => setEditing(false)
    return (
        <GlassCard className="space-y-3 p-4" data-testid={`review-item-${item.id}`}>
            <header className="flex flex-wrap items-center gap-2">
                {editable && <Checkbox checked={picked} onCheckedChange={onPick} aria-label={`Selecionar: ${name}`} />}
                <span className="text-xs text-muted-foreground">
                    {label}
                    {section && ` · ${section}`}
                </span>
                <ItemBadges item={item} />
                {/* A entrada que já existe mantém no diário quem a vê. */}
                <span className="ml-auto text-xs text-muted-foreground">{proposal?.current ? `No diário: ${JOURNAL_VISIBILITY_LABELS[proposal.current.visibility]}` : `${JOURNAL_VISIBILITY_LABELS[visibility.mode]}${visibility.mode === "members" ? ` (${visibility.memberIds.length})` : ""}`}</span>
            </header>
            {editing && proposal ? (
                <ProposalForm c={c} analysis={a} proposal={proposal} pending={review.pending} onCancel={close} onSave={(content) => review.send({ kind: "edit-proposal", ...one, content }, close)} />
            ) : editing ? (
                <TextForm item={item} pending={review.pending} onCancel={close} onSave={(content) => review.send({ kind: "edit", ...one, content }, close)} />
            ) : (
                <>
                    {proposal ? <ProposalCompare proposal={proposal} status={status} /> : <Text content={item.content} />}
                    {machine && !proposal && (
                        <details className="text-xs text-muted-foreground">
                            <summary className="cursor-pointer">Texto original da IA</summary>
                            <Text content={machine} />
                        </details>
                    )}
                    <EvidenceList item={item} startedAt={a.startedAt} />
                </>
            )}
            {editable && !editing && (
                <footer className="flex flex-wrap gap-2">
                    {status === "pending" && (proposal ? <ProposalActions item={item} proposal={proposal} review={review} /> : <Button size="sm" disabled={review.pending} onClick={() => review.send({ kind: "approve", ...many })}>Aprovar</Button>)}
                    {status === "pending" && (
                        <Button size="sm" variant="outline" disabled={review.pending} onClick={() => review.send({ kind: "reject", ...many })}>
                            Rejeitar
                        </Button>
                    )}
                    {status !== "pending" && (
                        <Button size="sm" variant="outline" disabled={review.pending} onClick={() => review.send({ kind: "reopen", ...many })}>
                            Reabrir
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
                    {!proposal?.current && (
                        <Button size="sm" variant="ghost" disabled={review.pending} onClick={onShare}>
                            Quem vê
                        </Button>
                    )}
                </footer>
            )}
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
