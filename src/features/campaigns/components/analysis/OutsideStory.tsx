"use client"

import { useId, useState } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import type { AnalysisItem } from "../../analysis/types"
import { useFact } from "../../hooks/useSessionAnalysis"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_PROPOSAL_KINDS, type JournalEntryKind } from "../../journal/constants"
import type { Campaign } from "../../types"
import type { Review } from "./ReviewItem"

/** "Isto aconteceu": o plano, a hipótese ou a conversa que a leitura deixou de fora vira uma proposta, sem IA. */
export function HappenedAction({ item, review }: { item: AnalysisItem; review: Review }) {
    const id = useId()
    const [open, setOpen] = useState(false)
    const [title, setTitle] = useState("")
    if (item.became) return <p className="text-xs text-muted-foreground">Virou uma proposta para o diário, em História.</p>
    return (
        <>
            <Button size="sm" variant="outline" disabled={review.pending} onClick={() => setOpen(true)}>
                Isto aconteceu
            </Button>
            <ConfirmDialog open={open} onOpenChange={setOpen} title="Levar para a história?" description="Vira uma proposta pendente para o diário, com a mesma fonte. Nada é mostrado aos jogadores." confirmLabel="Criar proposta" pending={review.pending} onConfirm={() => title.trim() && review.send({ kind: "happened", item: item.id, revision: item.review!.revision, title: title.trim() }, () => setOpen(false))}>
                <div className="space-y-1 text-sm">
                    <label htmlFor={id}>Título do acontecimento</label>
                    <Input id={id} value={title} maxLength={140} placeholder="Ex.: O grupo atacou a torre" onChange={(e) => setTitle(e.target.value)} />
                </div>
            </ConfirmDialog>
        </>
    )
}

/** Fato escrito pelo mestre: funciona mesmo sem IA, com a análise parada e antes de haver qualquer item. */
export function FactButton({ onClick }: { onClick: () => void }) {
    return (
        <Button size="sm" variant="outline" onClick={onClick}>
            <Plus aria-hidden /> Registrar um fato
        </Button>
    )
}

/** O formulário do fato. Fica na página, fora das abas e do estado vazio: o que a análise traz enquanto isso não o fecha. */
export function FactDialog({ c, rid, open, onOpenChange, onDone }: { c: Campaign; rid: string; open: boolean; onOpenChange: (open: boolean) => void; onDone: () => void }) {
    const id = useId()
    const fact = useFact(c, rid)
    // Repetir depois de uma falha usa a mesma operação: o fato não entra duas vezes.
    const empty = () => ({ operation: randomId(), title: "", text: "", kind: "event" as JournalEntryKind })
    const [form, setForm] = useState(empty)
    const ready = form.title.trim() && form.text.trim()
    return (
        <ConfirmDialog
            open={open}
            onOpenChange={onOpenChange}
            title="Registrar um fato"
            description="O que aconteceu e nenhuma fonte trouxe. Entra na revisão como proposta."
            confirmLabel="Registrar"
            pending={fact.isPending}
            onConfirm={() => {
                if (!ready) return
                // No erro, o texto digitado fica.
                fact.mutateAsync(form).then(() => {
                    onOpenChange(false)
                    setForm(empty())
                    onDone()
                }, () => undefined)
            }}
        >
            <div className="space-y-3 text-sm">
                <div className="space-y-1">
                    <span>Tipo</span>
                    <Select value={form.kind} onValueChange={(kind) => setForm({ ...form, kind: kind as JournalEntryKind })}>
                        <SelectTrigger aria-label="Tipo do fato">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {JOURNAL_PROPOSAL_KINDS.map((kind) => (
                                <SelectItem key={kind} value={kind}>
                                    {JOURNAL_ENTRY_KIND_LABELS[kind]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-1">
                    <label htmlFor={`${id}-title`}>Título</label>
                    <Input id={`${id}-title`} value={form.title} maxLength={140} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </div>
                <div className="space-y-1">
                    <label htmlFor={`${id}-text`}>O que aconteceu</label>
                    <Textarea id={`${id}-text`} rows={5} value={form.text} maxLength={6000} onChange={(e) => setForm({ ...form, text: e.target.value })} />
                </div>
                {!ready && <p className="text-xs text-muted-foreground">Preencha o título e o que aconteceu.</p>}
            </div>
        </ConfirmDialog>
    )
}
