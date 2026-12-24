"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowRight, CircleCheck, Clock3, History, Loader2, Quote, Sparkles, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { durationText } from "../../../arcs/calendar"
import { ARC_FAILURES, ARC_OUTCOME_LABELS, ARC_STAGE_LABELS } from "../../../arcs/constants"
import type { ProposalDto, SpanDto } from "../../../arcs/dto"
import { spanTitle } from "../../../arcs/agenda"
import { completionEffects, conflictOf, moveText, outcomeOf } from "../../../arcs/propose"
import type { Confidence, Proposal, StoryMove } from "../../../arcs/types"
import { CheckboxField } from "../../CheckboxField"
import { PreparationState } from "../PreparationState"
import { costText } from "../materials/materials-ui"
import { ClockDial } from "./ClockDial"
import { draftOf, draftProblem, FormDialog, JournalDraft, useForm, type EntryDraft } from "./arc-dialog"
import { DurationField, EntryRef, OptionalSelect, StepField, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

const CONFIDENCES: Record<Confidence, string> = { sure: "A IA tem certeza", likely: "Provável", unsure: "Em dúvida: confira o trecho" }
const HISTORY = 20

/** O que espera a decisão do mestre e o que ele já decidiu. */
export function ReviewView() {
    const { data, actions, editable } = useArcs()
    // Guarda a versão, e não a chave: uma proposta que muda depois de escolhida sai da escolha.
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
    const { proposals } = data
    const unknown = data.spans.filter((span) => span.hours === null)
    const selected = proposals.filter((row) => chosen.has(row.version) && !needsAnswer(row))
    const conflict = conflictOf(selected)
    const pick = (version: string, on: boolean) =>
        setChosen((now) => {
            const next = new Set(now)
            if (on) next.add(version)
            else next.delete(version)
            return next
        })
    return (
        <div className="space-y-4">
            <ReadingStatus />
            {unknown.map((span) => (
                <UnknownSpan key={`${span.id}:${span.revision}`} span={span} />
            ))}
            {editable && selected.length > 0 && (
                <div role="group" aria-label="Aceitar em conjunto" className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-black/80 px-3 py-2 text-sm text-white backdrop-blur">
                    <span className="mr-auto min-w-0">{conflict ?? (selected.length === 1 ? "1 proposta escolhida" : `${selected.length} propostas escolhidas`)}</span>
                    <Button size="sm" variant="ghost" onClick={() => setChosen(new Set())}>
                        Limpar
                    </Button>
                    <Button size="sm" disabled={actions.pending || Boolean(conflict)} onClick={() => void actions.run({ method: "post", path: "review", body: { action: "accept", proposals: selected.map(seenOf) } }).then((saved) => saved && setChosen(new Set()))}>
                        Aceitar escolhidas
                    </Button>
                    {!conflict && <Together selected={selected} />}
                </div>
            )}
            <PreparationState status={proposals.length ? "ready" : "empty"} loading={null} empty={{ icon: CircleCheck, title: "Nada para revisar.", description: "Quando o tempo passar ou um fato mover um relógio, a proposta aparece aqui." }}>
                <ul className="space-y-3" aria-label="Propostas">
                    <AnimatePresence initial={false}>
                        {proposals.map((proposal) => (
                            <motion.li key={proposal.key} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                                <ProposalCard proposal={proposal} chosen={chosen.has(proposal.version)} onChoose={(on) => pick(proposal.version, on)} />
                            </motion.li>
                        ))}
                    </AnimatePresence>
                </ul>
            </PreparationState>
            <Decisions />
        </div>
    )
}

/** O que a decisão leva: qual é a proposta e o que o mestre viu nela. */
const seenOf = ({ key, version }: ProposalDto) => ({ key, version })

/** Como cada relógio fica com exatamente as propostas escolhidas. */
function Together({ selected }: { selected: readonly ProposalDto[] }) {
    const { data } = useArcs()
    const rows = data.clocks.flatMap((clock) => {
        const own = selected.filter((row) => row.clockId === clock.id)
        return own.length ? [{ clock, ...outcomeOf(clock, clock.events, own) }] : []
    })
    if (!rows.length) return null
    return (
        <ul aria-label="Resultado da escolha" className="w-full space-y-0.5 text-xs tabular-nums text-white/70">
            {rows.map(({ clock, from, to, completes }) => (
                <li key={clock.id} className="break-words">
                    {clock.title}: {from} <ArrowRight className="inline size-3" aria-label="para" /> {to} de {clock.segments}
                    {completes && <span className="text-amber-100"> · {completionEffects(clock, data.clocks).join(" ")}</span>}
                </li>
            ))}
        </ul>
    )
}

/** Sem dizer quanto tempo passou, não dá para aceitar direto. */
const needsAnswer = (proposal: Proposal) => proposal.kind === "time" && proposal.hours === null

function ProposalCard({ proposal, chosen, onChoose }: { proposal: ProposalDto; chosen: boolean; onChoose: (on: boolean) => void }) {
    const { data, arcs, actions, editable, date } = useArcs()
    const [open, setOpen] = useState<"edit" | "postpone" | null>(null)
    const clock = data.clocks.find((row) => row.id === proposal.clockId)
    const arc = proposal.arcId ? arcs.get(proposal.arcId) : undefined
    const time = proposal.kind === "time"
    const title = time ? (data.plays.find((play) => play.id === proposal.playId)?.title ?? "Sessão") : (clock?.title ?? "Relógio")
    const headline = time ? (proposal.hours === null ? "Quanto tempo passou nesta sessão?" : `Passaram ${durationText(proposal.hours)} nesta sessão`) : proposal.kind === "deadline" ? "O prazo venceu" : proposal.kind === "revert" ? `Correção: ${moveText(proposal.delta || proposal.to - proposal.from)}` : `O relógio ${moveText(proposal.delta)}`
    const send = (body: { action: "accept"; proposals: ReturnType<typeof seenOf>[] } | ({ action: "dismiss" } & ReturnType<typeof seenOf>)) => void actions.run({ method: "post", path: "review", body })
    return (
        <article aria-label={`${headline}: ${title}`} data-testid="arc-proposal" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <div className="flex items-start gap-3">
                {clock ? (
                    <ClockDial value={proposal.from} next={proposal.to} segments={clock.segments} color={arc?.color} className="size-14" />
                ) : (
                    <span className="grid size-14 shrink-0 place-items-center rounded-full border border-primary/40 text-primary">
                        <Clock3 className="size-6" aria-hidden />
                    </span>
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                    <h4 className="break-words font-semibold text-white">{headline}</h4>
                    <p className="break-words text-xs text-white/70">{[title, arc?.title].filter(Boolean).join(" · ")}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-white/60">
                        {!time && (
                            <>
                                <span>
                                    {proposal.from} <ArrowRight className="inline size-3" aria-label="para" /> {proposal.to} de {clock?.segments}
                                </span>
                                <span aria-hidden>·</span>
                            </>
                        )}
                        <span>{date(proposal.at)}</span>
                    </p>
                </div>
                {editable && !needsAnswer(proposal) && (
                    <CheckboxField checked={chosen} onChange={onChoose} label={`Escolher ${title}`} labelClassName="sr-only">
                        Escolher
                    </CheckboxField>
                )}
            </div>
            <p className="break-words text-white/80">{proposal.why}</p>
            {(proposal.quote || proposal.factId) && (
                <div className="space-y-1.5 rounded-lg border-l-2 border-primary/60 bg-white/[0.03] px-3 py-2 text-xs text-white/75">
                    {proposal.quote && (
                        <p className="flex items-start gap-1.5">
                            <Quote className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">{proposal.quote}</span>
                        </p>
                    )}
                    {proposal.factId && <EntryRef id={proposal.factId} />}
                    {proposal.confidence && <p className="text-white/50">{CONFIDENCES[proposal.confidence]}</p>}
                </div>
            )}
            {proposal.effects.length > 0 && (
                <ul className="space-y-0.5 text-xs text-amber-100" aria-label="O que mais muda">
                    {proposal.effects.map((effect) => (
                        <li key={effect} className="break-words">
                            {effect}
                        </li>
                    ))}
                </ul>
            )}
            {editable && (
                <div className="flex flex-wrap gap-2 border-t border-white/10 pt-3">
                    {needsAnswer(proposal) ? (
                        <Button size="sm" disabled={actions.pending} onClick={() => setOpen("edit")}>
                            Responder
                        </Button>
                    ) : (
                        <>
                            <Button size="sm" disabled={actions.pending} onClick={() => send({ action: "accept", proposals: [seenOf(proposal)] })}>
                                Aceitar
                            </Button>
                            <Button size="sm" variant="outline" disabled={actions.pending} onClick={() => setOpen("edit")}>
                                {time ? "Corrigir" : "Ajustar e registrar"}
                            </Button>
                        </>
                    )}
                    {!time && (
                        <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => setOpen("postpone")}>
                            Adiar
                        </Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => send({ action: "dismiss", ...seenOf(proposal) })}>
                        Descartar
                    </Button>
                </div>
            )}
            {open === "edit" && (time ? <TimeDialog proposal={proposal} title={title} onClose={() => setOpen(null)} /> : <AdjustDialog proposal={proposal} title={title} segments={clock?.segments ?? 1} onClose={() => setOpen(null)} />)}
            {open === "postpone" && <PostponeDialog proposal={proposal} title={title} onClose={() => setOpen(null)} />}
        </article>
    )
}

/** Uma janela aberta decide sobre o que mostrava ao abrir. Se a proposta muda, o mestre confere a atual antes, sem perder o que escreveu. */
function useSeen(proposal: ProposalDto) {
    const { data, date } = useArcs()
    const [seen, see] = useState(proposal)
    const changed = seen.version !== proposal.version
    const segments = data.clocks.find((row) => row.id === proposal.clockId)?.segments
    return {
        seen: seenOf(seen),
        stale: changed ? "Confira a proposta atual." : null,
        notice: changed && (
            <div role="alert" className="space-y-2 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-50">
                <p className="break-words">
                    Esta proposta mudou enquanto a janela estava aberta. Agora: {proposal.why}
                    {proposal.kind === "time" ? proposal.hours !== null && ` Tempo lido: ${durationText(proposal.hours)}.` : ` O relógio vai de ${proposal.from} para ${proposal.to} de ${segments}.`} Data na história: {date(proposal.at)}.
                </p>
                {proposal.quote && <p className="break-words">“{proposal.quote}”</p>}
                {proposal.effects.map((effect) => (
                    <p key={effect} className="break-words">
                        {effect}
                    </p>
                ))}
                <Button type="button" size="sm" variant="outline" onClick={() => see(proposal)}>
                    Conferi, continuar
                </Button>
            </div>
        ),
    }
}

function TimeDialog({ proposal, title, onClose }: { proposal: ProposalDto; title: string; onClose: () => void }) {
    const { actions } = useArcs()
    const { seen, stale, notice } = useSeen(proposal)
    const { form, set, dirty } = useForm(() => ({ hours: proposal.hours }))
    return (
        <FormDialog title="Quanto tempo passou?" description={title} dirty={dirty} pending={actions.pending} problem={stale ?? (form.hours === null ? "Informe o tempo." : null)} submit="Salvar" onSubmit={() => actions.run({ method: "post", path: "review", body: { action: "edit", ...seen, hours: form.hours! } })} onClose={onClose}>
            {notice}
            <DurationField label="Tempo na história" value={form.hours} onChange={(hours) => set({ hours })} />
        </FormDialog>
    )
}

function AdjustDialog({ proposal, title, segments, onClose }: { proposal: ProposalDto; title: string; segments: number; onClose: () => void }) {
    const { actions, arcs } = useArcs()
    const { seen, stale, notice } = useSeen(proposal)
    const fixed = proposal.kind !== "move"
    const { form, set, dirty } = useForm(() => ({ delta: proposal.delta, note: "", entry: null as EntryDraft, step: null as string | null }))
    const steps = (proposal.arcId ? arcs.get(proposal.arcId)?.steps : undefined)?.filter((step) => !step.reached) ?? []
    const problem = stale ?? draftProblem(form.entry) ?? (form.step && !form.entry && !proposal.factId ? "Para alcançar um marco, registre no diário o que aconteceu." : null)
    return (
        <FormDialog
            title={title}
            description="Ajuste, se precisar, e conte no diário o que mudou."
            dirty={dirty}
            pending={actions.pending}
            problem={problem}
            submit="Aceitar"
            onSubmit={() => actions.run({ method: "post", path: "review", body: { action: "edit", ...seen, ...(fixed ? {} : { delta: form.delta }), note: form.note.trim(), ...draftOf(form.entry), ...(form.step ? { stepId: form.step } : {}) } })}
            onClose={onClose}
        >
            {notice}
            {!fixed && <StepField label="Este relógio" value={form.delta} max={segments} onChange={(delta) => set({ delta })} />}
            <JournalDraft value={form.entry} suggestion={proposal.completes ? `${title}: completou` : title} onChange={(entry) => set({ entry })} />
            {proposal.kind !== "revert" && steps.length > 0 && <OptionalSelect label="Marco alcançado" value={form.step} none="Nenhum" options={steps} onChange={(step) => set({ step })} />}
            <TextField label="Anotação" value={form.note} max={2000} rows={2} placeholder="Opcional. Só você lê." onChange={(note) => set({ note })} />
        </FormDialog>
    )
}

function PostponeDialog({ proposal, title, onClose }: { proposal: ProposalDto; title: string; onClose: () => void }) {
    const { actions } = useArcs()
    const { seen, stale, notice } = useSeen(proposal)
    const { form, set, dirty } = useForm(() => ({ hours: 24 as number | null }))
    return (
        <FormDialog title={`Adiar “${title}”`} description="A proposta volta quando este tempo passar na história." dirty={dirty} pending={actions.pending} problem={stale ?? (form.hours === null ? "Informe o tempo." : null)} submit="Adiar" onSubmit={() => actions.run({ method: "post", path: "review", body: { action: "postpone", ...seen, hours: form.hours! } })} onClose={onClose}>
            {notice}
            <DurationField label="Voltar depois de" value={form.hours} onChange={(hours) => set({ hours })} />
        </FormDialog>
    )
}

/** Passou um tempo, e ninguém disse quanto: nada se move até a resposta. */
function UnknownSpan({ span }: { span: SpanDto }) {
    const { data, actions, editable } = useArcs()
    const [hours, setHours] = useState<number | null>(null)
    const { id, kind, title, note, playId, entryId, routeId, revision } = span
    const name = spanTitle(span, data.plays)
    return (
        <section aria-label={`Tempo desconhecido: ${name}`} className="flex flex-wrap items-end gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-50">
            <div className="mr-auto min-w-0 basis-56 space-y-0.5">
                <h4 className="font-semibold">Quanto tempo passou?</h4>
                <p className="break-words text-xs text-amber-100/80">{name}. Os relógios não contam este período até você responder.</p>
            </div>
            {editable && (
                <>
                    <DurationField label="Tempo na história" value={hours} onChange={setHours} />
                    <Button size="sm" disabled={hours === null || actions.pending} onClick={() => void actions.run({ method: "put", path: `spans/${id}`, revision, body: { kind, title, hours, certainty: "exact", note, playId, entryId, routeId } })}>
                        Salvar
                    </Button>
                </>
            )}
        </section>
    )
}

/** Em que pé está a leitura da IA. O avanço por tempo não depende dela. */
function ReadingStatus() {
    const { data, actions, editable } = useArcs()
    const { run } = data
    const text = !run.available
        ? ARC_FAILURES.unavailable
        : run.state === "waiting"
          ? "Os fatos acabaram de mudar. A IA lê quando eles pararem."
          : run.state === "running"
            ? run.progress
                ? `${ARC_STAGE_LABELS[run.progress.stage]} (${run.progress.done} de ${run.progress.total})…`
                : "Lendo a história…"
            : run.failure
              ? ARC_FAILURES[run.failure]
              : run.pending
                ? "Há fatos que a IA ainda não leu ou não conseguiu confirmar."
                : run.finishedAt
                  ? `Última leitura da IA em ${new Date(run.finishedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.`
                  : "A IA ainda não leu esta história. O avanço por tempo não depende dela."
    return (
        <section aria-label="Leitura da IA" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/70">
            <p role={run.state === "failed" ? "alert" : "status"} className="mr-auto flex min-w-0 items-center gap-1.5">
                {run.state === "running" && <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
                {text}
            </p>
            {editable && (
                <>
                    <CheckboxField checked={run.auto} disabled={actions.pending} className="text-xs" onChange={(auto) => void actions.run({ method: "post", path: "auto", revision: run.revision, body: { auto } })}>
                        Ler sozinha depois de cada revisão
                    </CheckboxField>
                    {run.available && (
                        <Button size="sm" variant="outline" disabled={actions.pending || run.state === "running"} onClick={() => void actions.run({ method: "post", path: "analyze", revision: run.revision })}>
                            <Sparkles aria-hidden /> Ler agora
                        </Button>
                    )}
                </>
            )}
            {run.cost.calls > 0 && <p className="w-full text-white/50">Consumo nesta campanha: {costText(run.cost.usd)}</p>}
        </section>
    )
}

const VERDICT = { accepted: "Aceita", dismissed: "Descartada", postponed: "Adiada" } as const
function moveTitle(move: StoryMove, names: ReturnType<typeof useArcs>) {
    const arc = move.arcId ? names.arcs.get(move.arcId) : undefined
    if (move.source === "arc") return `${arc?.title ?? "Arco excluído"}: ${move.outcome ? ARC_OUTCOME_LABELS[move.outcome].toLowerCase() : "reaberto"}`
    if (move.source === "step") return `${arc?.title ?? "Arco excluído"}: marco “${arc?.steps.find((step) => step.id === move.stepId)?.title ?? "excluído"}”`
    if (move.source === "reading") return "Tempo de uma sessão"
    const clock = names.data.clocks.find((row) => row.id === move.clockId)?.title ?? "Relógio excluído"
    return move.delta ? `${clock} ${moveText(move.delta)}` : clock
}

/** As decisões, da mais nova para a mais antiga. As desfeitas ficam no histórico. */
function Decisions() {
    const names = useArcs()
    const { data, actions, editable, date } = names
    const [all, setAll] = useState(false)
    if (!data.moves.length) return null
    return (
        <section aria-label="Decisões" className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <History className="size-4 text-primary" aria-hidden /> Decisões
            </h3>
            <ul className="space-y-1.5">
                {(all ? data.moves : data.moves.slice(0, HISTORY)).map((move) => (
                    <li key={move.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/10 px-3 py-2 text-xs ${move.active ? "text-white/80" : "text-white/45"}`}>
                        <span className="min-w-0 flex-1 basis-48 space-y-0.5">
                            <span className={`block break-words ${move.active ? "" : "line-through"}`}>{moveTitle(move, names)}</span>
                            <span className="block text-white/50">
                                {move.active ? VERDICT[move.verdict] : "Desfeita"} · {date(move.at)}
                            </span>
                            {move.note && <span className="block break-words text-white/60">{move.note}</span>}
                        </span>
                        {move.entryId && <EntryRef id={move.entryId} />}
                        {editable && move.active && (
                            <Button size="sm" variant="ghost" disabled={actions.pending} aria-label={`Desfazer: ${moveTitle(move, names)}`} onClick={() => void actions.run({ method: "post", path: "review", body: { action: "undo", moveId: move.id } })}>
                                <Undo2 aria-hidden /> Desfazer
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            {!all && data.moves.length > HISTORY && (
                <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
                    Mostrar mais antigas
                </Button>
            )}
        </section>
    )
}
