"use client"

import { useId, useMemo, useRef, useState } from "react"
import { ArrowLeft, Loader2, Timer, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { timingRequest, useApplyTiming, useTiming, useTimingDraft, type TimingRequest } from "../../../hooks/useAdventureTiming"
import { compare, suggestionsIn } from "../../../timing/compare"
import type { TimingApplyInput } from "../../../timing/schema"
import type { TimingDto } from "../../../timing/types"
import { count, isApplicable, warningsOf } from "../../../timing/view"
import { CopyWizard } from "../CopyWizard"
import { TimingReview, TimingTargets, type Choice } from "./TimingReview"
import { TimingFacts, TimingRuns } from "./TimingRuns"
import { Bottlenecks, TimingScenes } from "./TimingScenes"

/** O previsto e o tempo de mesa de uma aventura (DND-180): comparar, rever e, se o mestre quiser, aplicar ao que ainda vai ser jogado. */
export function TimingDialog({ campaignId, close }: { campaignId: string; close: () => void }) {
    // O mestre pode seguir daqui para a aventura ou a campanha em que ainda dá para aplicar.
    const [current, go] = useState(campaignId)
    const [saving, save] = useState<{ id: string; name: string } | null>(null)
    const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
    if (saving) return <CopyWizard kind="adventure" source={saving} close={close} />
    return (
        <GlassModal open onOpenChange={(next) => !next && close()}>
            <GlassModalContent
                size="full"
                onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    opener?.focus()
                }}
            >
                <TimingBody key={current} campaignId={current} go={go} save={save} close={close} />
            </GlassModalContent>
        </GlassModal>
    )
}

interface Moves {
    go: (campaignId: string) => void
    save: (source: { id: string; name: string }) => void
    close: () => void
}
type Failure = { error: string; conflict: boolean }
function TimingBody({ campaignId, ...moves }: { campaignId: string } & Moves) {
    const { data, isError, isFetching, refetch } = useTiming(campaignId)
    // Ficam aqui, e não no conteúdo: a releitura pode tirar a revisão da tela com o pedido ainda sem resposta.
    const drafts = useTimingDraft(campaignId)
    const { busy, apply } = useApplyTiming(campaignId)
    const [failure, fail] = useState<Failure | null>(null)
    const { pending } = drafts.draft
    /** O pedido guardado já ficou sem resposta uma vez, agora ou antes de a janela ser reaberta. */
    const [unsure, doubt] = useState(!!pending)
    const send = async (request: TimingRequest) => {
        fail(null)
        drafts.hold(request)
        const result = await apply(request)
        doubt("unknown" in result)
        if ("unknown" in result) return
        if ("error" in result) {
            drafts.hold(undefined)
            return fail(result)
        }
        drafts.clear()
        toast.success(`${count(result.applied, "cena com a duração revista", "cenas com a duração revista")}.`)
        moves.close()
    }
    return (
        <div className="space-y-5">
            <GlassModalHeader>
                <GlassModalTitle className="flex items-center gap-2 pr-6">
                    <Timer className="size-5 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">Previsto e tempo de mesa{data?.name && ` de “${data.name}”`}</span>
                </GlassModalTitle>
                <GlassModalDescription>As suas execuções desta aventura, sem as pausas. Só você vê, e nada muda sem você aplicar.</GlassModalDescription>
            </GlassModalHeader>
            {pending && unsure && (
                <div role="alert" className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <p>O servidor não confirmou, e não dá para saber se as durações foram gravadas. Tentar de novo não aplica duas vezes.</p>
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" disabled={busy} onClick={() => void send(pending)}>
                            {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Tentar de novo
                        </Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => drafts.hold(undefined)}>
                            Deixar como está
                        </Button>
                    </div>
                </div>
            )}
            {/* Com erro ao atualizar, o que já estava na tela pode não ser mais de quem lê. */}
            {isError ? (
                <ErrorState title="Não foi possível comparar as durações" isRetrying={isFetching} onRetry={() => void refetch()} />
            ) : !data ? (
                <div role="status" aria-label="Comparando as durações" className="space-y-3">
                    <Skeleton className="h-16 w-full rounded-xl" />
                    <Skeleton className="h-24 w-full rounded-xl" />
                    <Skeleton className="h-40 w-full rounded-xl" />
                </div>
            ) : !data.runs.length ? (
                <EmptyState icon={Timer} title="Ainda não há o que comparar" description={data.open ? "A partida em andamento entra depois de encerrada." : "As durações aparecem quando uma sessão desta aventura for jogada pelo Escudo do Mestre e encerrada."} />
            ) : (
                <TimingContent timing={data} drafts={drafts} busy={busy} failure={failure} fail={fail} apply={(body) => void send(timingRequest(body))} {...moves} />
            )}
        </div>
    )
}

interface ContentProps extends Pick<Moves, "go" | "save"> {
    timing: TimingDto
    drafts: ReturnType<typeof useTimingDraft>
    busy: boolean
    failure: Failure | null
    fail: (failure: Failure | null) => void
    apply: (body: TimingApplyInput) => void
}
function TimingContent({ timing, drafts: { draft, include, pick, setMinutes }, busy, failure, fail, apply, go, save }: ContentProps) {
    const { campaignId, name, sessions, canEdit } = timing
    const [reviewing, review] = useState(false)
    // As escolhas esperam pelo pedido no ar ou sem desfecho conhecido.
    const waiting = busy || !!draft.pending
    const heading = useRef<HTMLHeadingElement>(null)
    const step = useId()
    const without = useMemo(() => new Set(draft.without), [draft.without])
    const comparison = useMemo(() => compare(timing, without), [timing, without])
    const choices = useMemo(() => suggestionsIn(sessions, without).map((row): Choice => ({ ...row, picked: draft.picks[row.scene.id] ?? !row.scene.locked, next: draft.minutes[row.scene.id] ?? row.minutes })), [sessions, without, draft])
    const picked = choices.filter((choice) => choice.picked)
    const warnings = warningsOf(timing, comparison)
    const inReview = reviewing && canEdit && choices.length > 0
    /** Ao trocar de etapa, o foco vai para o título dela: o botão usado sumiu. */
    const show = (next: boolean) => {
        review(next)
        fail(null)
        requestAnimationFrame(() => heading.current?.focus())
    }
    const send = () => {
        const known = new Set(timing.runs.map((run) => run.key))
        apply({
            without: draft.without.filter((run) => known.has(run)),
            scenes: picked.map(({ scene, next, minutes }) => ({ id: scene.id, minutes: next, suggested: minutes, revision: scene.revision })),
            dismissed: choices.flatMap((choice) => (choice.picked ? [] : [choice.scene.id])),
        })
    }
    return (
        <div role="group" aria-labelledby={step} className="space-y-5">
            <h3 id={step} ref={heading} tabIndex={-1} className="rounded-lg text-base font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                {inReview ? "Rever estimativas" : "Comparação"}
            </h3>
            <p aria-live="polite" className="sr-only">
                {`${count(comparison.runs.length, "execução na conta", "execuções na conta")}, ${count(choices.length, "estimativa a rever", "estimativas a rever")}.`}
            </p>
            {inReview ? (
                <TimingReview timing={timing} choices={choices} disabled={waiting} pick={pick} setMinutes={setMinutes} />
            ) : (
                <>
                    <TimingFacts timing={timing} comparison={comparison} without={without} />
                    {warnings.length > 0 && (
                        <ul aria-label="Limites desta comparação" className="space-y-1 text-sm text-amber-200">
                            {warnings.map((warning) => (
                                <li key={warning} className="flex items-start gap-1.5">
                                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {warning}
                                </li>
                            ))}
                        </ul>
                    )}
                    <TimingRuns timing={timing} without={without} include={include} />
                    <Bottlenecks rows={comparison.bottlenecks} />
                    <TimingScenes timing={timing} without={without} />
                    {(!canEdit || !sessions.some((session) => session.scenes.some(isApplicable))) && <TimingTargets timing={timing} go={go} save={() => save({ id: campaignId, name })} />}
                </>
            )}
            {failure && (
                <p role="alert" className="text-sm text-amber-200">
                    {failure.error}
                    {failure.conflict && (choices.length ? " Suas escolhas continuam aqui: confira os valores de agora e aplique de novo." : " A comparação já mostra como está agora.")}
                </p>
            )}
            {canEdit && choices.length > 0 && (
                <div className="flex flex-wrap justify-end gap-2">
                    {inReview ? (
                        <>
                            <Button type="button" variant="ghost" disabled={busy} onClick={() => show(false)}>
                                <ArrowLeft aria-hidden /> Voltar
                            </Button>
                            <Button type="button" disabled={waiting || !picked.length} onClick={send}>
                                {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Aplicar a {count(picked.length, "cena", "cenas")}
                            </Button>
                        </>
                    ) : (
                        <Button type="button" onClick={() => show(true)}>
                            Rever {count(choices.length, "estimativa", "estimativas")}
                        </Button>
                    )}
                </div>
            )}
        </div>
    )
}
