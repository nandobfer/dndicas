"use client"

import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassCard } from "@/components/ui/glass-card"
import { JOURNAL_STATE_FIELDS } from "@/features/campaign-shared/journal/StateCard"
import { alertLabels } from "../../analysis/constants"
import type { AnalysisItem, SessionAnalysis } from "../../analysis/types"
import type { Review } from "./ReviewItem"

type State = NonNullable<AnalysisItem["state"]>
export const stateFieldLabel = (section: string) => JOURNAL_STATE_FIELDS.find((field) => field.key === section)?.label ?? "Situação"

/** "Hoje × Depois da sessão" de um campo da situação atual. */
export function StateCompare({ item, state }: { item: AnalysisItem; state: State }) {
    const approved = item.review?.status === "approved"
    return (
        <div className="space-y-2 text-sm">
            <div className="grid gap-3 md:grid-cols-2">
                {!approved && (
                    <section aria-label="Hoje" className="space-y-1 rounded-lg border border-white/10 p-3">
                        <h5 className="text-xs font-semibold text-muted-foreground">Hoje</h5>
                        <p className="whitespace-pre-wrap">{state.current || <span className="text-muted-foreground">Vazio</span>}</p>
                    </section>
                )}
                <section aria-label="Depois da sessão" className="space-y-1 rounded-lg border border-white/10 p-3">
                    <h5 className="text-xs font-semibold text-muted-foreground">Depois da sessão</h5>
                    <p className="whitespace-pre-wrap">{item.content.text}</p>
                </section>
            </div>
            {!approved && state.late && <p className="text-xs text-amber-300">Uma sessão posterior já mudou este campo: esta não o troca.</p>}
            {!approved && !state.late && state.draft !== state.current && <p className="text-xs text-amber-300">Há um rascunho seu neste campo (“{state.draft || "vazio"}”). Aprovar o substitui.</p>}
        </div>
    )
}

/** Confirma a situação de uma vez: ela vale na hora para o grupo todo. */
export function StateApply({ analysis: a, items, review }: { analysis: SessionAnalysis; items: AnalysisItem[]; review: Review }) {
    const [open, setOpen] = useState(false)
    const list = items.filter((item) => item.review?.status === "pending" && !item.state?.late)
    if (!list.length) return null
    return (
        <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="min-w-0 flex-1 text-sm">Onde o grupo ficou ao fim da sessão. Ajuste ou rejeite os campos antes de confirmar.</p>
            <Button disabled={review.pending} onClick={() => setOpen(true)}>
                Atualizar a situação ({list.length})
            </Button>
            <ConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title="Atualizar a situação atual?"
                description="Todos os jogadores passam a ver na hora:"
                items={list.map((item) => {
                    const alerts = (item.review?.alerts ?? []).map((alert) => alertLabels[alert])
                    return `${stateFieldLabel(item.section)}: ${item.content.text ?? ""}${alerts.length ? ` (Atenção: ${alerts.join("; ")})` : ""}`
                })}
                confirmLabel="Atualizar"
                pending={review.pending}
                onConfirm={() => review.send({ kind: "apply-state", items: list.map((item) => ({ id: item.id, revision: item.review!.revision })), state: a.stateRevision ?? 0 }, () => setOpen(false))}
            />
        </GlassCard>
    )
}
