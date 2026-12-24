"use client"

import { useState } from "react"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { randomId } from "@/lib/random-id"
import { audienceOf, batchRefusal, isPublishable, nameOf } from "../../analysis/review-groups"
import type { AnalysisItem, BatchResult } from "../../analysis/types"
import { useBatchApply } from "../../hooks/useSessionAnalysis"
import { JOURNAL_VISIBILITY_LABELS } from "../../journal/constants"
import type { Campaign } from "../../types"

/** Quem lê cada item, por extenso, para o mestre conferir antes de confirmar. */
function audiences(c: Campaign, items: AnalysisItem[]) {
    const groups = new Map<string, AnalysisItem[]>()
    for (const item of items) {
        const audience = audienceOf(item)
        const names = audience?.mode === "members" ? audience.memberIds.flatMap((id) => c.members.find((m) => m.id === id)?.name ?? []).join(", ") : ""
        const label = isPublishable(item) ? "Vai na próxima publicação da análise" : !audience ? "Quem já vê a entrada" : names || JOURNAL_VISIBILITY_LABELS[audience.mode]
        groups.set(label, [...(groups.get(label) ?? []), item])
    }
    return [...groups]
}

const Names = ({ items }: { items: { id: string; name: string; reason?: string }[] }) => (
    <ul className="space-y-1">
        {items.map(({ id, name, reason }) => (
            <li key={id}>
                {name}
                {reason && <span className="text-muted-foreground"> · {reason}</span>}
            </li>
        ))}
    </ul>
)

/** Aprovação em conjunto: o que pede uma decisão fica de fora, e o que falhar é listado com o motivo. */
export function BatchApplyDialog({ c, rid, items, onClose }: { c: Campaign; rid: string; items: AnalysisItem[]; onClose: () => void }) {
    const batch = useBatchApply(c, rid)
    // O pedido é o que estava na tela ao abrir: a lista atualizada não muda o que se está confirmando.
    const [{ chosen, operation }] = useState(() => ({ chosen: items, operation: randomId() }))
    const [result, setResult] = useState<BatchResult | null>(null)
    const refused = chosen.flatMap((item) => {
        const reason = batchRefusal(item)
        return reason ? [{ id: item.id, name: nameOf(item), reason }] : []
    })
    const ready = chosen.filter((item) => !refused.some((row) => row.id === item.id))
    const name = (id: string) => nameOf(chosen.find((item) => item.id === id) ?? { content: {} })
    const send = () =>
        batch.mutate(
            { operation, items: ready.map((item) => ({ id: item.id, revision: item.review!.revision, entry: item.proposal?.current?.revision ?? null })) },
            { onSuccess: (answer) => (answer.left.length ? setResult(answer) : onClose()) },
        )
    if (result)
        return (
            <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={`${result.applied.length} de ${ready.length} aprovados`} description="O que ficou continua pendente:" confirmLabel="Entendi" cancelLabel="Fechar" onConfirm={onClose}>
                <div role="status" className="max-h-60 overflow-y-auto rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm">
                    <Names items={result.left.map(({ id, reason }) => ({ id, name: name(id), reason }))} />
                </div>
            </ConfirmDialog>
        )
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={ready.length ? `Aprovar ${ready.length} ${ready.length === 1 ? "item" : "itens"}?` : "Nada para aprovar em conjunto"}
            description={ready.length ? "As entradas do diário valem na hora para quem as vê." : "Os itens escolhidos pedem uma decisão, um a um."}
            confirmLabel={ready.length ? "Aprovar" : "Entendi"}
            pending={batch.isPending}
            onConfirm={ready.length ? send : onClose}
        >
            <div className="max-h-72 space-y-3 overflow-y-auto text-sm">
                {audiences(c, ready).map(([label, list]) => (
                    <section key={label} aria-label={label} className="space-y-1 rounded-lg border border-white/10 p-3">
                        <h4 className="text-xs font-semibold text-muted-foreground">
                            {label} ({list.length})
                        </h4>
                        <Names items={list.map((item) => ({ id: item.id, name: nameOf(item) }))} />
                    </section>
                ))}
                {refused.length > 0 && (
                    <section aria-label="Ficam de fora" className="space-y-1 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3">
                        <h4 className="text-xs font-semibold text-amber-200">Ficam de fora ({refused.length})</h4>
                        <Names items={refused} />
                    </section>
                )}
            </div>
        </ConfirmDialog>
    )
}
