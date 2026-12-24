"use client"

import { useState, type ReactNode } from "react"
import { ArrowLeft, Check, CircleDashed, CirclePause, Flag, Loader2, Pencil, Plus, Route, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import { ARC_KIND_LABELS, ARC_KINDS, ARC_OUTCOME_LABELS, ARC_OUTCOMES, type ArcKind, type ArcOutcome } from "../../../arcs/constants"
import type { ArcDto, ArcStepDto } from "../../../arcs/dto"
import type { PlanNode } from "../../../plan/types"
import { PreparationState } from "../PreparationState"
import { ArcEditor, useSaveArc } from "./ArcEditor"
import { ClockCard } from "./ClockCard"
import { ClockDial } from "./ClockDial"
import { ClockEditor } from "./ClockEditor"
import { FormDialog, useForm } from "./arc-dialog"
import { EntriesField, EntryRef, Field, OptionalSelect, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

export const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3"

export function ArcsList({ nodes }: { nodes: readonly PlanNode[] }) {
    const { data, arcs, navigation, editable } = useArcs()
    const [kind, setKind] = useState<ArcKind | null>(null)
    const [creating, setCreating] = useState(false)
    const opened = navigation.location.arc ? arcs.get(navigation.location.arc) : undefined
    if (opened) return <ArcDetail key={opened.id} arc={opened} nodes={nodes} />
    const shown = data.arcs.filter((arc) => !kind || arc.kind === kind)
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
                <div className="mr-auto w-full max-w-60">
                    <OptionalSelect label="Tipo de arco" value={kind} none="Todos" options={ARC_KINDS.map((id) => ({ id, title: ARC_KIND_LABELS[id] }))} onChange={(next) => setKind(next as ArcKind | null)} />
                </div>
                {editable && (
                    <Button onClick={() => setCreating(true)}>
                        <Plus aria-hidden /> Novo arco
                    </Button>
                )}
            </div>
            <PreparationState
                status={shown.length ? "ready" : data.arcs.length ? "no-results" : "empty"}
                loading={null}
                empty={{ icon: Route, title: "Nenhum arco ainda.", description: "Um arco é o que um personagem, um NPC, uma facção ou a trama quer alcançar, com ou sem o grupo por perto.", action: editable ? { label: "Criar arco", onClick: () => setCreating(true) } : undefined }}
                noResults={{ icon: Route, title: "Nenhum arco deste tipo.", action: { label: "Ver todos", onClick: () => setKind(null) } }}
            >
                <ul className={GRID} aria-label="Arcos">
                    {shown.map((arc) => (
                        <li key={arc.id} className="min-w-0">
                            <ArcCard arc={arc} />
                        </li>
                    ))}
                </ul>
            </PreparationState>
            {creating && <ArcEditor nodes={nodes} onSaved={(arc) => navigation.go({ arc })} onClose={() => setCreating(false)} />}
        </div>
    )
}

const reachedText = (arc: ArcDto) => `${arc.steps.filter((step) => step.reached).length} de ${arc.steps.length} marcos`

function ArcState({ arc }: { arc: ArcDto }) {
    if (arc.ending) return <span className="inline-flex items-center gap-1 text-xs text-white/70"><Flag className="size-3" aria-hidden /> {ARC_OUTCOME_LABELS[arc.ending.outcome]}</span>
    if (arc.idle === null) return null
    return <span className="inline-flex items-center gap-1 text-xs text-amber-200"><CirclePause className="size-3" aria-hidden /> Parado há {arc.idle} sessões</span>
}

function ArcCard({ arc }: { arc: ArcDto }) {
    const { data, entries, navigation } = useArcs()
    const clocks = data.clocks.filter((clock) => clock.arcId === arc.id)
    const owner = arc.ownerEntryId ? entries.get(arc.ownerEntryId) : undefined
    return (
        <button type="button" data-testid="arc-card" onClick={() => navigation.go({ arc: arc.id })} className={cn("flex h-full w-full min-w-0 flex-col gap-2 rounded-xl border border-white/10 border-l-4 bg-white/[0.03] p-3 text-left transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", arc.ending && "opacity-60")} style={{ borderLeftColor: arc.color }}>
            <span className="text-xs text-white/50">{[ARC_KIND_LABELS[arc.kind], owner?.title].filter(Boolean).join(" · ")}</span>
            <span className="break-words text-sm font-semibold text-white">{arc.title}</span>
            {(arc.summary || arc.motivation) && <span className="line-clamp-3 break-words text-xs text-white/70">{arc.summary || arc.motivation}</span>}
            {clocks.length > 0 && (
                <span className="flex flex-wrap gap-2">
                    {clocks.slice(0, 4).map((clock) => (
                        <ClockDial key={clock.id} value={clock.value} segments={clock.segments} color={arc.color} className="size-9" />
                    ))}
                </span>
            )}
            <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/50">
                {arc.steps.length > 0 && <span>{reachedText(arc)}</span>}
                <ArcState arc={arc} />
            </span>
        </button>
    )
}

function Told({ label, children }: { label: string; children: string }) {
    if (!children) return null
    return (
        <div className="space-y-1">
            <dt className="text-xs text-white/50">{label}</dt>
            <dd className="whitespace-pre-line break-words text-sm text-white/85">{children}</dd>
        </div>
    )
}
function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={title} className="min-w-0 space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center gap-2">
                <h4 className="mr-auto text-sm font-semibold text-white">{title}</h4>
                {action}
            </div>
            {children}
        </section>
    )
}

function ArcDetail({ arc, nodes }: { arc: ArcDto; nodes: readonly PlanNode[] }) {
    const { data, actions, navigation, editable, date } = useArcs()
    const [open, setOpen] = useState<"edit" | "clock" | "end" | null>(null)
    const close = () => setOpen(null)
    const clocks = data.clocks.filter((clock) => clock.arcId === arc.id)
    const { ending } = arc
    return (
        <article aria-label={arc.title} className="space-y-4">
            <Button size="sm" variant="ghost" onClick={() => navigation.go({ arc: null })}>
                <ArrowLeft aria-hidden /> Todos os arcos
            </Button>
            <header className="flex flex-wrap items-start gap-3 border-l-4 pl-3" style={{ borderColor: arc.color }}>
                <div className="mr-auto min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                        {ARC_KIND_LABELS[arc.kind]} {arc.ownerEntryId && <EntryRef id={arc.ownerEntryId} />} <ArcState arc={arc} />
                    </p>
                    <h3 className="break-words text-lg font-semibold text-white">{arc.title}</h3>
                    {ending && (
                        <p className="break-words text-xs text-white/60">
                            {ARC_OUTCOME_LABELS[ending.outcome]} em {date(ending.at)}. {ending.note} {ending.entryId && <EntryRef id={ending.entryId} />}
                        </p>
                    )}
                </div>
                {editable && (
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => setOpen("edit")}>
                            <Pencil aria-hidden /> Editar
                        </Button>
                        {ending ? (
                            <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => void actions.run({ method: "post", path: "outcome", body: { arcId: arc.id, outcome: null, note: "", entryId: null } })}>
                                Reabrir
                            </Button>
                        ) : (
                            <Button size="sm" variant="ghost" onClick={() => setOpen("end")}>
                                <Flag aria-hidden /> Encerrar arco
                            </Button>
                        )}
                    </div>
                )}
            </header>
            <div className="grid items-start gap-4 lg:grid-cols-2">
                <div className="min-w-0 space-y-4">
                    <Block title="Intenção">
                        <dl className="space-y-3">
                            <Told label="Resumo">{arc.summary}</Told>
                            <Told label="O que quer e por quê">{arc.motivation}</Told>
                            <Told label="Se ninguém intervier">{arc.stakes}</Told>
                            <Told label="Passado">{arc.background}</Told>
                        </dl>
                        {!arc.summary && !arc.motivation && !arc.stakes && !arc.background && <p className="text-sm text-white/60">Ainda não há nada escrito sobre este arco.</p>}
                        {arc.involved.length > 0 && (
                            <ul className="flex flex-wrap gap-1.5" aria-label="Envolvidos">
                                {arc.involved.map((id) => (
                                    <li key={id}>
                                        <EntryRef id={id} />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Block>
                    <Opportunities arc={arc} />
                </div>
                <div className="min-w-0 space-y-4">
                    <Block title="Marcos">
                        {arc.steps.length ? (
                            <ol className="space-y-2">
                                {arc.steps.map((step) => (
                                    <Step key={step.id} arc={arc} step={step} />
                                ))}
                            </ol>
                        ) : (
                            <p className="text-sm text-white/60">Nenhum marco. Eles dizem o que precisa acontecer no arco, mesmo longe do grupo.</p>
                        )}
                    </Block>
                    <Block
                        title="Relógios"
                        action={
                            editable && (
                                <Button size="sm" variant="outline" onClick={() => setOpen("clock")}>
                                    <Plus aria-hidden /> Relógio
                                </Button>
                            )
                        }
                    >
                        {clocks.length ? clocks.map((clock) => <ClockCard key={clock.id} clock={clock} showArc={false} />) : <p className="text-sm text-white/60">Nenhum relógio mede este arco.</p>}
                    </Block>
                </div>
            </div>
            {open === "edit" && <ArcEditor arc={arc} nodes={nodes} onClose={close} />}
            {open === "clock" && <ClockEditor arcId={arc.id} onClose={close} />}
            {open === "end" && <EndDialog arc={arc} onClose={close} />}
        </article>
    )
}

function Step({ arc, step }: { arc: ArcDto; step: ArcStepDto }) {
    const { data, actions, editable } = useArcs()
    const [marking, setMarking] = useState(false)
    const node = data.nodes.find((row) => row.id === step.nodeId)
    const mark = (reached: boolean, factId: string | null) => actions.run({ method: "post", path: "steps", body: { arcId: arc.id, stepId: step.id, reached, factId } })
    return (
        <li className="flex items-start gap-2 text-sm">
            {step.reached ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-label="Alcançado" /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-white/40" aria-label="Ainda não" />}
            <div className="min-w-0 flex-1 space-y-1">
                <p className="break-words text-white/90">{step.title}</p>
                {step.conditions && <p className="whitespace-pre-line break-words text-xs text-white/60">{step.conditions}</p>}
                {node && <p className="text-xs text-white/50">No plano: {node.title}</p>}
                {step.factId ? <EntryRef id={step.factId} /> : step.entryId && <EntryRef id={step.entryId} />}
            </div>
            {editable && step.marked && (
                <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => void mark(false, null)}>
                    Desmarcar
                </Button>
            )}
            {editable && !step.reached && (
                <Button size="sm" variant="ghost" onClick={() => setMarking(true)}>
                    Marcar
                </Button>
            )}
            {marking && <MarkDialog step={step} pending={actions.pending} onMark={(factId) => mark(true, factId)} onClose={() => setMarking(false)} />}
        </li>
    )
}

/** Um marco só é alcançado com algo que aconteceu. */
function MarkDialog({ step, pending, onMark, onClose }: { step: ArcStepDto; pending: boolean; onMark: (factId: string) => Promise<boolean>; onClose: () => void }) {
    const { form, set, dirty } = useForm(() => ({ fact: [] as string[] }))
    return (
        <FormDialog title="Marco alcançado" description={step.title} dirty={dirty} pending={pending} problem={form.fact.length ? null : "Escolha o que aconteceu."} submit="Marcar" onSubmit={() => onMark(form.fact[0]!)} onClose={onClose}>
            <EntriesField label="O que aconteceu" hint="Uma entrada do diário marcada como “Já aconteceu na história”." value={form.fact} onChange={(fact) => set({ fact })} />
        </FormDialog>
    )
}

const OUTCOMES = ARC_OUTCOMES.map((value) => ({ value, label: ARC_OUTCOME_LABELS[value] }))
function EndDialog({ arc, onClose }: { arc: ArcDto; onClose: () => void }) {
    const { actions } = useArcs()
    const { form, set, dirty } = useForm(() => ({ outcome: "completed" as ArcOutcome, note: "", entry: [] as string[] }))
    return (
        <FormDialog title={`Encerrar “${arc.title}”`} description="Os relógios dele ficam como estão, e você pode reabrir depois." dirty={dirty} pending={actions.pending} submit="Encerrar arco" onSubmit={() => actions.run({ method: "post", path: "outcome", body: { arcId: arc.id, outcome: form.outcome, note: form.note.trim(), entryId: form.entry[0] ?? null } })} onClose={onClose}>
            <Field label="Como terminou">
                <OptionTabs aria-label="Como terminou" options={OUTCOMES} value={form.outcome} onChange={(outcome) => set({ outcome })} />
            </Field>
            <TextField label="Consequências" value={form.note} max={2000} rows={3} onChange={(note) => set({ note })} />
            <EntriesField label="Entrada do diário" hint="Opcional." value={form.entry} onChange={(entry) => set({ entry })} />
        </FormDialog>
    )
}

/** As do mestre e as que a IA sugeriu. Uma sugestão só entra no arco quando ele guarda. */
function Opportunities({ arc }: { arc: ArcDto }) {
    const { data, actions, editable, plan } = useArcs()
    const save = useSaveArc()
    const [keeping, setKeeping] = useState<string | null>(null)
    const { run } = data
    const busy = run.state === "running"
    const ideas = data.ideas.find((row) => row.arcId === arc.id)?.items ?? []
    const drop = (ideaId: string) => actions.run({ method: "post", path: "idea-drop", body: { arcId: arc.id, ideaId } })
    const keep = async (idea: { id: string; text: string }) => {
        setKeeping(idea.id)
        // O que não vai no comando fica como está no plano.
        if (await save([{ type: "arc-update", arc: { id: arc.id, title: arc.title, color: arc.color, summary: arc.summary, opportunities: [...arc.opportunities, idea] } }])) await drop(idea.id)
        setKeeping(null)
    }
    return (
        <Block
            title="Como o grupo pode participar"
            action={
                editable &&
                run.available && (
                    <Button size="sm" variant="outline" disabled={actions.pending || busy} onClick={() => void actions.run({ method: "post", path: "ideas", revision: run.revision, body: { arcId: arc.id } })}>
                        {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles aria-hidden />} Sugerir participação
                    </Button>
                )
            }
        >
            {arc.opportunities.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-sm text-white/85">
                    {arc.opportunities.map((row) => (
                        <li key={row.id} className="whitespace-pre-line break-words">
                            {row.text}
                        </li>
                    ))}
                </ul>
            ) : (
                !ideas.length && <p className="text-sm text-white/60">Nenhuma oportunidade escrita.</p>
            )}
            {ideas.length > 0 && (
                <ul className="space-y-2" aria-label="Sugestões da IA">
                    {ideas.map((idea) => (
                        <li key={idea.id} className="flex items-start gap-2 rounded-lg border border-dashed border-primary/40 p-2 text-sm text-white/80">
                            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" aria-label="Sugestão da IA" />
                            <span className="min-w-0 flex-1 whitespace-pre-line break-words">{idea.text}</span>
                            {editable && (
                                <span className="flex shrink-0 gap-1">
                                    <Button size="sm" variant="ghost" disabled={!plan || keeping !== null || actions.pending} onClick={() => void keep(idea)}>
                                        Guardar
                                    </Button>
                                    <Button size="icon" variant="ghost" aria-label="Descartar sugestão" disabled={keeping !== null || actions.pending} onClick={() => void drop(idea.id)}>
                                        <X aria-hidden />
                                    </Button>
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Block>
    )
}
