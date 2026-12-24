"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/opex/dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { HISTORY_KIND_LABELS, HISTORY_KINDS, UNCERTAIN_PREFIX } from "../../../history/constants"
import type { HistoryApplyDto, HistoryItemDto, HistoryWithdrawDto } from "../../../history/dto"
import { effective } from "../../../history/types"
import { importsOf, previewHistory } from "../../../history/view"
import { plural } from "../materials/materials-ui"
import { useHistory } from "./history-context"

const LISTED = 8
const nameOf = (item: HistoryItemDto) => `${HISTORY_KIND_LABELS[item.kind]}: ${effective(item).title}`
const countsOf = (items: readonly HistoryItemDto[]) =>
    HISTORY_KINDS.flatMap((kind) => {
        const count = items.filter((item) => item.kind === kind).length
        return count ? [`${HISTORY_KIND_LABELS[kind]}: ${count}`] : []
    }).join(" · ")

function Names({ title, rows }: { title: string; rows: readonly string[] }) {
    if (!rows.length) return null
    return (
        <section aria-label={title} className="space-y-1 rounded-lg border border-white/10 p-2">
            <h4 className="text-xs font-semibold text-white/80">{title}</h4>
            <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-white/75">
                {rows.map((row, i) => (
                    <li key={i}>{row}</li>
                ))}
            </ul>
        </section>
    )
}

/** Mostra o que entra, onde, e quem passa a ler. As revisões vistas aqui vão junto: o que mudou desde então fica de fora. */
export function ApproveDialog({ ids, batch, onClose }: { ids: readonly string[]; batch: boolean; onClose: () => void }) {
    const { dto, items, actions, drafts } = useHistory()
    const [operation] = useState(() => crypto.randomUUID())
    const [share, setShare] = useState<ReadonlySet<string>>(new Set())
    const [wish, setWish] = useState(false)
    const [result, setResult] = useState<HistoryApplyDto | null>(null)
    const preview = previewHistory(ids, dto, batch)
    const { enters, added, readers, entries } = preview
    const next = enters.some((item) => item.kind === "next")
    const sure = (item: HistoryItemDto) => !wish && !preview.uncertain.includes(item)
    const nodes = dto.plan.nodes
    const linked = enters.flatMap((item) => {
        const { node } = effective(item)
        const target = nodes.find((row) => row.id === node)
        if (!target || item.update || !sure(item)) return []
        if (item.kind === "event" && !target.entryId) return [`“${target.title}” fica marcado como acontecido`]
        return item.kind === "point" && dto.plan.current !== target.id ? [`O ponto atual do plano passa para “${target.title}”`] : []
    })
    const point = enters.find((item) => item.kind === "point")
    const replaced = point ? [effective(point).text && dto.state.situation, effective(point).loose.length > 0 && dto.state.pendingDecision].filter((text): text is string => Boolean(text)) : []
    const unsaved = enters.filter((item) => drafts.has(item.id))
    const confirm = async () => {
        if (result || !enters.length) return onClose()
        const done = await actions.approve({ items: ids.flatMap((id) => (items.has(id) ? [{ id, revision: items.get(id)!.revision }] : [])), uncertain: wish, share: [...share], seen: { entries, plan: dto.plan.revision, state: dto.state.revision }, batch }, operation)
        if (!done) return
        if (done.left.length) return setResult(done)
        toast.success(`${plural(done.applied.length, ["item entrou", "itens entraram"])} na campanha.`)
        onClose()
    }
    if (result)
        return (
            <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={result.applied.length ? "Parte ficou de fora" : "Nada entrou"} description={result.applied.length ? `${plural(result.applied.length, ["item entrou", "itens entraram"])} na campanha.` : "A campanha continua como estava."} confirmLabel="Entendi" onConfirm={onClose}>
                <Names title="Ficou para revisar" rows={result.left.map(({ id, reason }) => `${items.has(id) ? nameOf(items.get(id)!) : "Item removido"}. ${reason}`)} />
            </ConfirmDialog>
        )
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={enters.length ? `Aprovar ${plural(enters.length, ["item", "itens"])}?` : "Nada para aprovar"} description={next ? "Os capítulos e a sessão entram no fim da linha do tempo, marcados como sugeridos." : "Entradas novas do diário nascem visíveis só para você. O que já estava escrito continua."} confirmLabel={enters.length ? "Aprovar" : "Entendi"} pending={actions.busy} onConfirm={() => void confirm()}>
            <div className="max-h-[50dvh] space-y-2 overflow-y-auto">
                {enters.length > LISTED ? <p className="text-sm text-white/75">{countsOf(enters)}</p> : <Names title="Vai entrar" rows={enters.filter((item) => !added.includes(item)).map(nameOf)} />}
                <Names title="Vai junto, porque os escolhidos dependem" rows={added.map(nameOf)} />
                <Names title="No plano" rows={linked} />
                {replaced.length > 0 && <Names title="Sai do seu rascunho da situação" rows={replaced} />}
                {readers.length > 0 && (
                    <section aria-label="Entradas que os jogadores já leem" className="space-y-2 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2">
                        <h4 className="text-xs font-semibold text-amber-100">Jogadores já leem estas entradas</h4>
                        <p className="text-xs text-amber-100/80">O texto novo entra como segredo, só para você. Marque onde ele pode aparecer para quem já lê.</p>
                        {readers.map(({ entry, title }) => (
                            <label key={entry} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm text-white">
                                <Checkbox
                                    checked={share.has(entry)}
                                    aria-label={`Mostrar aos jogadores em ${title}`}
                                    onCheckedChange={() =>
                                        setShare((before) => {
                                            const after = new Set(before)
                                            if (!after.delete(entry)) after.add(entry)
                                            return after
                                        })
                                    }
                                />
                                <span className="min-w-0 break-words">{title}</span>
                            </label>
                        ))}
                    </section>
                )}
                {!batch && enters.length > 0 && !next && (
                    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 p-2 text-sm text-white">
                        <Checkbox className="mt-0.5" checked={wish} onCheckedChange={() => setWish(!wish)} aria-label="Aprovar como incerto" />
                        <span>
                            Aprovar como incerto
                            <span className="block text-xs text-white/60">O texto começa com “{UNCERTAIN_PREFIX.trim()}” e nada é marcado como acontecido.</span>
                        </span>
                    </label>
                )}
                {!wish && preview.uncertain.length > 0 && <Names title="Entra como não confirmado, como você respondeu" rows={preview.uncertain.map(nameOf)} />}
                {unsaved.length > 0 && (
                    <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                        Você não salvou o que escreveu em: {unsaved.map(nameOf).join(", ")}. Entra a última versão salva.
                    </p>
                )}
            </div>
        </ConfirmDialog>
    )
}

/** Retira um item ou uma importação inteira, e conta o que ficou por ter mudado depois. */
export function WithdrawDialog({ what, onClose }: { what: { item: HistoryItemDto } | { batch: string }; onClose: () => void }) {
    const { dto, actions } = useHistory()
    const [rows] = useState(() => ("item" in what ? [what.item] : dto.items.filter((item) => item.applied?.batch === what.batch)))
    const [result, setResult] = useState<HistoryWithdrawDto | null>(null)
    const single = "item" in what
    const confirm = async () => {
        if (result) return onClose()
        const done = await actions.withdraw(single ? { item: { id: what.item.id, revision: what.item.revision } } : { batch: what.batch })
        if (!done) return
        if (done.kept.length) return setResult(done)
        toast.success(single ? "O item saiu da campanha e voltou para a revisão." : "A importação foi desfeita.")
        onClose()
    }
    if (result)
        return (
            <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={result.withdrawn.length ? "Desfeito, com ressalvas" : "Nada foi retirado"} description="O que mudou depois da importação foi mantido." confirmLabel="Entendi" onConfirm={onClose}>
                <Names title="Ficou na campanha" rows={result.kept.map(({ title, reason }) => `${title}: ${reason}`)} />
            </ConfirmDialog>
        )
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} variant="destructive" title={single ? `Retirar “${effective(what.item).title}”?` : `Desfazer a importação de ${plural(rows.length, ["item", "itens"])}?`} description="Sai só o que a importação acrescentou. O que foi escrito ou mudado depois continua, e os itens voltam para a revisão." confirmLabel={single ? "Retirar" : "Desfazer"} pending={actions.busy} onConfirm={() => void confirm()}>
            {!single && (rows.length > LISTED ? <p className="text-sm text-white/75">{countsOf(rows)}</p> : <Names title="Vai sair" rows={rows.map(nameOf)} />)}
        </ConfirmDialog>
    )
}

export function ImportsDialog({ onClose }: { onClose: () => void }) {
    const { dto, editable, actions, withdraw } = useHistory()
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Importações</DialogTitle>
                    <DialogDescription>Cada aprovação pode ser desfeita de uma vez.</DialogDescription>
                </DialogHeader>
                <ul className="max-h-[60dvh] space-y-2 overflow-y-auto">
                    {importsOf(dto.items).map(({ batch, at, items }) => (
                        <li key={batch} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 p-3">
                            <span className="min-w-0 flex-1 basis-48 text-sm text-white">
                                {new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                                <span className="block text-xs text-white/60">{items.length === 1 ? nameOf(items[0]!) : countsOf(items)}</span>
                            </span>
                            {editable && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={actions.busy}
                                    onClick={() => {
                                        onClose()
                                        withdraw({ batch })
                                    }}
                                >
                                    <Undo2 aria-hidden /> Desfazer
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            </DialogContent>
        </Dialog>
    )
}
