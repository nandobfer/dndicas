"use client"

import { useId, useState } from "react"
import { CheckCheck, CircleStop, Loader2, RotateCcw, X } from "lucide-react"
import { toast } from "sonner"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Field } from "@/components/ui/opex/field"
import { Textarea } from "@/components/ui/opex/textarea"
import type { PregenDraftsState } from "../../../hooks/usePregenDrafts"
import { PREGEN_LIMITS as L, PREGEN_PART_LABELS, type PregenPart } from "../../../pregens/constants"
import type { PregenApprovalDto, PregenBatchDto, PregenDraftDto } from "../../../pregens/dto"
import { plural } from "../materials/materials-ui"
import { PregenBalance } from "./PregenBalance"
import { PregenDraftCard, spentText } from "./PregenDraftCard"

const REDO_TEXT: Record<PregenPart, string> = {
    sheet: "A IA escolhe tudo de novo, e as escolhas de agora saem da ficha. História, guia e retrato ficam como estão: confira se ainda combinam.",
    story: "A história e a parte que todos veem são reescritas. A ficha, o guia e o retrato não mudam.",
    guide: "O que só quem joga lê é reescrito, junto com a ligação com a trama. O resto não muda.",
    portrait: "Um retrato novo entra no lugar do atual. O anterior continua na biblioteca de imagens.",
}

export function RedoDialog({ draft, part, pending, onConfirm, onClose }: { draft: PregenDraftDto; part: PregenPart; pending: boolean; onConfirm: (guidance: string) => void; onClose: () => void }) {
    const id = useId()
    const [guidance, setGuidance] = useState("")
    const label = PREGEN_PART_LABELS[part]
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={`Refazer ${label.toLowerCase()} de ${draft.name}?`}
            description={`${REDO_TEXT[part]} Isto usa a IA e pode ter custo.${draft.approved ? " O personagem volta para a revisão." : ""}`}
            confirmLabel="Refazer"
            pending={pending}
            onConfirm={() => onConfirm(guidance)}
        >
            {draft.parts[part].edited && (
                <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                    Você mudou esta parte. O que você escreveu será trocado.
                </p>
            )}
            <Field id={id} label="O que mudar (opcional)">
                <Textarea id={id} rows={3} maxLength={L.guidance} value={guidance} onChange={(event) => setGuidance(event.target.value)} />
            </Field>
            {part !== "guide" && <p className="text-xs text-white/60">Não escreva segredos aqui: o pedido orienta o que todos os jogadores veem.</p>}
        </ConfirmDialog>
    )
}

function BatchRow({ batch, editable, disabled, actions }: { batch: PregenBatchDto; editable: boolean; disabled: boolean; actions: PregenDraftsState }) {
    const who = `${plural(batch.count, ["personagem", "personagens"])} de nível ${batch.level}`
    const cost = spentText(batch.spent)
    const running = batch.state === "running"
    return (
        <li aria-label={`Pedido de ${who}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/80">
            <span className="mr-auto min-w-0">
                {running && <Loader2 className="mr-1.5 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
                {running ? `Montando o grupo: ${who}.` : batch.state === "ready" ? `Grupo montado: ${who}.` : batch.state === "stopped" ? `Pedido parado: ${who}.` : `O grupo de ${who} não foi montado. ${batch.failure ?? ""}`}
                {cost && <span className="block text-xs text-white/60">{cost}</span>}
            </span>
            {editable && running && (
                <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void actions.stopBatch(batch)}>
                    <CircleStop aria-hidden /> Parar pedido
                </Button>
            )}
            {editable && (batch.state === "failed" || batch.state === "stopped") && (
                <>
                    <Button size="sm" variant="outline" disabled={disabled} onClick={() => void actions.retryBatch(batch)}>
                        <RotateCcw aria-hidden /> Tentar de novo
                    </Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void actions.dismissBatch(batch)}>
                        <X aria-hidden /> Dispensar
                    </Button>
                </>
            )}
        </li>
    )
}

/** Revisão do que a IA criou, dentro do banco. Aprovar é o que mostra o personagem aos jogadores. */
export function PregenDrafts({ state, paused, open }: { state: PregenDraftsState; paused: boolean; open: (pregenId: string) => (() => void) | undefined }) {
    const { query, busy } = state
    const [redoing, redo] = useState<{ id: string; part: PregenPart }>()
    const [asking, ask] = useState<{ kind: "discard" | "exposure"; id: string }>()
    const [refused, refuse] = useState<PregenApprovalDto["refused"]>([])
    const { data } = query
    if (!data) return query.isError ? <ErrorState card size="sm" title="Não foi possível carregar os personagens em revisão." onRetry={() => void query.refetch()} isRetrying={query.isFetching} /> : null
    const drafts = data.drafts.filter((draft) => !draft.approved)
    if (!drafts.length && !data.batches.length && !refused.length) return null
    const editable = data.canEdit
    const disabled = paused || busy || query.isError
    const ready = drafts.filter((draft) => draft.ready)
    const find = (id?: string) => drafts.find((draft) => draft.id === id)
    const target = find(asking?.id),
        redoTarget = find(redoing?.id)
    const approve = async (chosen: readonly PregenDraftDto[], exposure = false) => {
        const items = chosen.flatMap(({ id, revision, sheetRevision, portraitMissing }) => (sheetRevision === null ? [] : [{ id, revision, sheet: sheetRevision, withoutPortrait: portraitMissing, exposure }]))
        const result = await state.approve(items)
        ask(undefined)
        if (!result) return
        refuse(result.refused)
        if (result.approved.length) toast.success(result.approved.length === 1 ? "Personagem aprovado e disponível para os jogadores." : `${result.approved.length} personagens aprovados e disponíveis para os jogadores.`)
    }
    return (
        <section aria-label="Personagens em revisão" className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
                <h3 className="mr-auto font-semibold text-white">Em revisão</h3>
                {editable && ready.length > 1 && (
                    <Button size="sm" disabled={disabled} onClick={() => void approve(ready)}>
                        <CheckCheck aria-hidden /> Aprovar os {ready.length} prontos
                    </Button>
                )}
            </div>
            <p className="text-sm text-white/60">Só você vê estes personagens. Ao aprovar, a ficha é conferida e aparece para os jogadores.</p>
            {query.isError && (
                <p role="alert" className="text-sm text-amber-100">
                    Não foi possível atualizar a revisão. Os botões voltam quando a lista estiver em dia.
                </p>
            )}
            {refused.length > 0 && (
                <div role="alert" className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <ul className="min-w-0 flex-1 space-y-1">
                        {refused.map(({ id, name, reasons }) => (
                            <li key={id}>
                                <strong>{name} não foi aprovado.</strong> {reasons.join(" ")}
                            </li>
                        ))}
                    </ul>
                    <Button size="icon" variant="ghost" aria-label="Fechar aviso" onClick={() => refuse([])}>
                        <X aria-hidden />
                    </Button>
                </div>
            )}
            {data.batches.length > 0 && (
                <ul aria-label="Pedidos" className="space-y-2">
                    {data.batches.map((batch) => (
                        <BatchRow key={batch.id} batch={batch} editable={editable} disabled={disabled} actions={state} />
                    ))}
                </ul>
            )}
            {drafts.length > 0 && data.balance && <PregenBalance balance={data.balance} />}
            <ul aria-label="Personagens" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {drafts.map((draft) => (
                    <PregenDraftCard
                        key={draft.id}
                        draft={draft}
                        images={data.images}
                        editable={editable}
                        disabled={disabled}
                        onOpen={draft.pregenId ? open(draft.pregenId) : undefined}
                        onApprove={() => (draft.exposure ? ask({ kind: "exposure", id: draft.id }) : void approve([draft]))}
                        onRedo={(part) => redo({ id: draft.id, part })}
                        onResume={() => void state.resume(draft)}
                        onStop={() => void state.stop(draft)}
                        onDiscard={() => ask({ kind: "discard", id: draft.id })}
                    />
                ))}
            </ul>
            {redoing && redoTarget && <RedoDialog draft={redoTarget} part={redoing.part} pending={busy} onClose={() => redo(undefined)} onConfirm={(guidance) => void state.redo(redoTarget, redoing.part, guidance).then((saved) => saved && redo(undefined))} />}
            {asking && target && (
                <ConfirmDialog
                    open
                    onOpenChange={() => ask(undefined)}
                    title={asking.kind === "discard" ? `Descartar ${target.name}?` : `Mostrar o retrato de ${target.name} aos jogadores?`}
                    description={asking.kind === "discard" ? "A ficha, a história e o guia saem do banco. O que já foi gasto com a IA não volta." : "O retrato está marcado como “Só mestre”. Ao aprovar, os jogadores passam a vê-lo."}
                    confirmLabel={asking.kind === "discard" ? "Descartar" : "Mostrar e aprovar"}
                    variant={asking.kind === "discard" ? "destructive" : "default"}
                    pending={busy}
                    onConfirm={() => (asking.kind === "discard" ? void state.discard(target).then(() => ask(undefined)) : void approve([target], true))}
                />
            )}
        </section>
    )
}
