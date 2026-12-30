"use client"

import Link from "next/link"
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { ArrowRight, CircleAlert, CircleCheck, Loader2 } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { useCloseGuard } from "@/features/desktop/windows/close-guard"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { useClosing, useClosingActions } from "../../hooks/useSessionClosing"
import type { ClosingInput } from "../../play/closing-schema"
import type { ClosingDto } from "../../play/dto"
import { campaignRoutes } from "../../routes"
import { StoryAfterPlay } from "../conclusion/StoryChoice"
import { PreparationLoading } from "../preparation/PreparationSkeletons"
import { ClosingSources } from "./ClosingSources"
import { useUpdateHold } from "@/features/desktop/update-activity"

/** O que veio depois de salvar: a revisão, que pode ainda estar esperando as transcrições. */
export function ReviewStep({ campaignId, dto, newTab, ended, onClose }: { campaignId: string; dto: ClosingDto; /** Na mesa, a revisão abre em outra aba do navegador. */ newTab?: boolean; /** A partida acabou de terminar: também é a hora de decidir sobre a história. */ ended?: boolean; onClose: () => void }) {
    const { analysis } = dto
    return (
        <div className="space-y-4">
            <p role="status" className="flex items-start gap-2 text-sm text-white/80">
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden />
                <span>{analysis.waiting ? "Tudo guardado. A análise começa quando a transcrição das gravações terminar." : "Tudo guardado. Na revisão você confere a história, o roteiro e o mundo antes de qualquer coisa valer."}</span>
            </p>
            {ended && <StoryAfterPlay campaignId={campaignId} newTab={newTab} />}
            <DialogActions>
                <Button variant="ghost" onClick={onClose}>
                    Agora não
                </Button>
                <Button asChild>
                    <Link href={campaignRoutes.analysis(campaignId, analysis.id)} {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})} onClick={onClose}>
                        Revisar a sessão <ArrowRight aria-hidden />
                    </Link>
                </Button>
            </DialogActions>
        </div>
    )
}
export const DialogActions = ({ children }: { children: ReactNode }) => <div className="flex flex-col-reverse gap-2 border-t border-white/10 pt-3 sm:flex-row sm:justify-end">{children}</div>
export const FormError = ({ children }: { children: ReactNode }) => (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-50">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 space-y-2">{children}</div>
    </div>
)

/** Só fecha com o que foi escrito já salvo ou descartado de propósito. */
export function GuardedModal({ title, description, dirty, busy, size = "lg", onClose, children }: { title: string; description: string; dirty: boolean; busy: boolean; size?: "lg" | "full"; onClose: () => void; /** Recebe o fechar que confere antes. */ children: (close: () => void) => ReactNode }) {
    const [leaving, leave] = useState(false)
    const [closing, setClosing] = useCloseGuard(dirty)
    const close = () => {
        if (busy) return
        if (dirty) leave(true)
        else onClose()
    }
    return (
        <>
            <GlassModal open onOpenChange={(open) => !open && close()}>
                <GlassModalContent size={size}>
                    <GlassModalHeader>
                        <GlassModalTitle>{title}</GlassModalTitle>
                        <GlassModalDescription>{description}</GlassModalDescription>
                    </GlassModalHeader>
                    <div className="mt-4 space-y-4">{children(close)}</div>
                </GlassModalContent>
            </GlassModal>
            <ConfirmDialog open={leaving || !!closing} onOpenChange={(open) => !open && (leave(false), setClosing(null))} title="Descartar o que você escreveu?" description="O que ainda não foi salvo se perde." confirmLabel="Descartar" variant="destructive" onConfirm={() => (onClose(), closing?.())} />
        </>
    )
}

const ClosingSkeleton = () => (
    <PreparationLoading label="Carregando a partida" className="space-y-4">
        <Skeleton className="h-10 bg-white/[0.07]" />
        <Skeleton className="h-36 bg-white/[0.07]" />
        <Skeleton className="h-20 bg-white/[0.07]" />
        <Skeleton className="h-28 bg-white/[0.07]" />
    </PreparationLoading>
)

/** Encerrar a partida no Escudo (`ending`) e, depois, corrigir o que ela entrega à revisão. */
export function ClosingDialog({ campaignId, playId, newTab, ending = false, onClose }: { campaignId: string; playId: string; newTab?: boolean; ending?: boolean; onClose: () => void }) {
    const selection = useRef<string[]>([])
    const query = useClosing(campaignId, playId, selection)
    const [guard, setGuard] = useState({ dirty: false, busy: false })
    return (
        <GuardedModal
            title={ending ? "Encerrar a partida" : "Fontes da sessão"}
            description={ending ? "Confira o que a revisão vai usar. Só você vê, e nada vale no diário antes da sua aprovação." : "O que a análise lê além das gravações. Mudar aqui pede para reprocessar; o que você já decidiu fica."}
            {...guard}
            onClose={onClose}
        >
            {(close) =>
                query.data ? (
                    <ClosingForm campaignId={campaignId} dto={query.data} selection={selection} recheck={query.refetch} notesStatus={query.fetchStatus === "idle" ? query.status : "pending"} newTab={newTab} ending={ending} onGuard={setGuard} onClose={close} />
                ) : query.isError ? (
                    <ErrorState title="Não foi possível abrir a partida" description={apiErrorMessage(query.error, "Tente de novo.")} onRetry={() => void query.refetch()} />
                ) : (
                    <ClosingSkeleton />
                )
            }
        </GuardedModal>
    )
}

const inputOf = ({ summary, notes, without, shared, finished }: ClosingDto["closing"], elapsed: number | null): ClosingInput => ({ summary, notes, without, shared, finished, elapsed })
const baseOf = ({ closing, elapsed, elapsedVersion }: ClosingDto) => ({ ...closing, elapsed, elapsedVersion })
const NO_PLAN = "none"

const same = (a: ClosingInput, b: ClosingInput) => JSON.stringify(a) === JSON.stringify(b)

function ClosingForm({ campaignId, dto, selection, recheck, notesStatus, newTab, ending, onGuard, onClose }: { campaignId: string; dto: ClosingDto & { checkedShared?: string[] }; selection: { current: string[] }; recheck: () => Promise<unknown>; notesStatus: "pending" | "success" | "error"; newTab?: boolean; ending: boolean; /** O que a janela precisa saber antes de fechar. */ onGuard: (guard: { dirty: boolean; busy: boolean }) => void; onClose: () => void }) {
    const actions = useClosingActions(campaignId)
    const [base, setBase] = useState(() => baseOf(dto))
    const [value, setValue] = useState(() => inputOf(dto.closing, dto.elapsed))
    const [saved, setSaved] = useState(false)
    useLayoutEffect(() => { selection.current = value.shared }, [selection, value.shared])
    useEffect(() => {
        // Durante a releitura, journal fica vazio por segurança. Só a resposta confirma a seleção.
        if (notesStatus !== "success") return
        const visible = new Set(dto.journal.map(note => note.id))
        const checked = new Set([...dto.closing.shared, ...(dto.checkedShared ?? [])])
        // Uma escolha feita durante o GET pode ter saído das recentes sem perder acesso.
        if (value.shared.some(id => !visible.has(id) && !checked.has(id))) void recheck()
        const reconcile = <T extends { shared: string[] }>(current: T): T => {
            const shared = current.shared.filter(id => visible.has(id) || !checked.has(id))
            return shared.length === current.shared.length ? current : { ...current, shared }
        }
        setValue(reconcile)
        setBase(reconcile)
    }, [notesStatus, dto.journal, dto.closing.shared, dto.checkedShared, value.shared, recheck])
    const { id } = dto.play
    const busy = actions.isPending
    const dirty = !saved && !same(value, inputOf(base, base.elapsed))
    useUpdateHold("editing", dirty || busy)
    useEffect(() => onGuard({ dirty, busy }), [onGuard, dirty, busy])
    const live = dto.recordings.some((recording) => !recording.endedAt)
    const disabled = busy || !dto.canEdit
    // Outra janela salvou antes: o texto daqui continua, e o mestre decide qual vale. Se for igual, não há o que decidir.
    const synced = same(value, inputOf(dto.closing, dto.elapsed))
    // Um tempo que o mestre não tocou aqui segue o que o calendário disser, e não há o que decidir.
    const timed = value.elapsed !== base.elapsed
    const behind = !saved && !busy && !synced && (dto.closing.revision !== base.revision || (timed && dto.elapsedVersion !== base.elapsedVersion))

    const submit = () => {
        const onSuccess = () => setSaved(true)
        // O tempo também se corrige em Arcos e tempo: só vai quando mudou aqui.
        const input: ClosingInput = timed ? { ...value, elapsedVersion: base.elapsedVersion } : { ...value, elapsed: undefined }
        if (ending && dto.play.status === "open") actions.mutate({ type: "end", id, input }, { onSuccess })
        else actions.mutate({ type: "save", id, input, revision: synced ? dto.closing.revision : base.revision }, { onSuccess })
    }
    if (saved) return <ReviewStep campaignId={campaignId} dto={dto} newTab={newTab} ended={ending} onClose={onClose} />
    return (
        <>
            {ending && live && <p className="text-sm text-amber-200">A gravação continua até você encerrá-la no controle dela.</p>}
            {!ending && <PlanLink dto={dto} disabled={disabled} pending={busy} onLink={(sessionId) => actions.mutate({ type: "plan", id, sessionId })} />}
            <ClosingSources dto={dto} value={value} disabled={disabled} onChange={setValue} />
            {notesStatus === "error" && (
                <FormError>
                    <p>Não foi possível atualizar as notas do diário. Suas escolhas foram mantidas, mas algumas notas podem estar fora da lista.</p>
                    <Button type="button" size="sm" variant="outline" onClick={() => void recheck()}>Tentar de novo</Button>
                </FormError>
            )}
            {behind ? (
                <FormError>
                    <p>As fontes ou o tempo da história mudaram em outra janela. O que você escreveu continua aqui.</p>
                    <div className="flex flex-wrap gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                                setBase(baseOf(dto))
                                if (!timed) setValue({ ...value, elapsed: dto.elapsed })
                            }}
                        >
                            Manter o meu
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                setBase(baseOf(dto))
                                setValue(inputOf(dto.closing, dto.elapsed))
                            }}
                        >
                            Usar o da outra janela
                        </Button>
                    </div>
                </FormError>
            ) : (
                actions.isError && (
                    <FormError>
                        <p>{apiErrorMessage(actions.error, "Não foi possível salvar.")} O que você escreveu continua aqui.</p>
                    </FormError>
                )
            )}
            <DialogActions>
                <Button variant="ghost" disabled={busy} onClick={onClose}>
                    {ending ? "Continuar jogando" : "Cancelar"}
                </Button>
                {dto.canEdit && (
                    <Button disabled={busy || behind || (!ending && !dirty)} onClick={submit}>
                        {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} {ending ? "Encerrar partida" : "Salvar fontes"}
                    </Button>
                )}
            </DialogActions>
        </>
    )
}

/** A sessão do plano que esta partida jogou. Trocar refaz só a comparação com o roteiro. */
function PlanLink({ dto, disabled, pending, onLink }: { dto: ClosingDto; disabled: boolean; pending: boolean; onLink: (sessionId: string | null) => void }) {
    const [asked, ask] = useState<string | null>(null)
    const now = dto.play.sessionId ?? NO_PLAN
    const title = asked === NO_PLAN ? "fora do plano" : `“${dto.sessions.find((session) => session.id === asked)?.title ?? ""}”`
    return (
        <div className="space-y-1.5 text-sm">
            <span className="block font-semibold text-white">Sessão do plano</span>
            <Select value={now} disabled={disabled} onValueChange={(next) => next !== now && ask(next)}>
                <SelectTrigger aria-label="Sessão do plano">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value={NO_PLAN}>Não estava no plano</SelectItem>
                    {dto.sessions.map((session) => (
                        <SelectItem key={session.id} value={session.id}>
                            {[session.title, session.chapter].filter(Boolean).join(" · ")}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <ConfirmDialog
                open={asked !== null}
                onOpenChange={(open) => !open && ask(null)}
                title="Trocar a sessão do plano?"
                description={`A partida passa a ser ${title}. Só a comparação com o roteiro é refeita; o que você já aprovou continua.`}
                confirmLabel="Trocar"
                pending={pending}
                onConfirm={() => {
                    onLink(asked === NO_PLAN ? null : asked)
                    ask(null)
                }}
            />
        </div>
    )
}
