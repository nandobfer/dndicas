"use client"

import { useMemo, useState, type ReactNode } from "react"
import { CalendarCog, CalendarPlus, ChevronLeft, ChevronRight, Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { cn } from "@/lib/utils"
import { agendaOf, monthOf, spanTitle, type AgendaItem } from "../../../arcs/agenda"
import { certainDate, durationText, momentOf, stepPeriod, type StoryCalendar } from "../../../arcs/calendar"
import { SPAN_KIND_LABELS } from "../../../arcs/constants"
import type { SpanDto } from "../../../arcs/dto"
import type { StoryDate } from "../../../arcs/types"
import { playDate } from "../../../play/when"
import type { PlanNode } from "../../../plan/types"
import { CalendarEditor } from "./CalendarEditor"
import { DateDialog, SpanDialog } from "./TimeDialogs"
import { EntryRef, PlanRef } from "./arcs-fields"
import { useArcs } from "./arcs-context"
import { usePreparationView } from "../../../hooks/usePreparationTelemetry"
import { MARKED } from "../../../hooks/useMarkedPlace"
import { markOf } from "../../../world/links"

const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")
const KIND_TEXT: Record<AgendaItem["kind"], string> = { span: "Tempo que passou", date: "Data marcada", deadline: "Prazo de relógio", completed: "Relógio completo" }
const KIND_TONE: Record<AgendaItem["kind"], string> = { span: "bg-white/40", date: "bg-primary", deadline: "bg-amber-400", completed: "bg-emerald-400" }

type Dialog = { type: "calendar" } | { type: "span"; span?: SpanDto; playId?: string } | { type: "date"; date?: StoryDate } | { type: "remove-span"; span: SpanDto } | { type: "remove-date"; date: StoryDate }

export function CalendarView({ nodes }: { nodes: readonly PlanNode[] }) {
    const { data, actions, editable, navigation } = useArcs()
    usePreparationView("calendar", { active: navigation.location.area === "arcos-e-tempo", ready: true, elements: data.spans.length + data.dates.length + data.clocks.length })
    const [dialog, ask] = useState<Dialog | null>(null)
    const close = () => ask(null)
    const calendar = data.calendar.value
    const timed = new Set(data.spans.map((span) => span.playId))
    const untimed = data.plays.filter((play) => !timed.has(play.id))
    return (
        <div className="space-y-4">
            {editable && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => ask({ type: "date" })}>
                        <CalendarPlus aria-hidden /> Marcar data
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => ask({ type: "calendar" })}>
                        <CalendarCog aria-hidden /> {calendar ? "Editar calendário" : "Criar calendário"}
                    </Button>
                </div>
            )}
            {calendar ? <Month key={`${data.calendar.revision}:${data.now}`} calendar={calendar} /> : <p className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/70">Sem calendário, o tempo é contado em dias desde o começo da campanha. Tudo funciona assim. Com um calendário, as datas ganham dia, mês e ano.</p>}
            <div className="grid items-start gap-4 lg:grid-cols-2">
                <Records title="Tempo que passou" empty="Nenhum tempo registrado ainda.">
                    {[...data.spans].reverse().map((span) => (
                        <SpanRow key={span.id} span={span} onEdit={() => ask({ type: "span", span })} onRemove={() => ask({ type: "remove-span", span })} />
                    ))}
                </Records>
                <div className="space-y-4">
                    <Records title="Datas marcadas" empty="Nenhuma data marcada.">
                        {[...data.dates]
                            .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity))
                            .map((date) => (
                                <Record key={date.id} mark={markOf("date", date.id)} title={date.title} text={certainDate(calendar, date.start, date.end, date.certainty)} note={date.note} entryId={date.entryId} nodeId={date.nodeId} onEdit={() => ask({ type: "date", date })} onRemove={() => ask({ type: "remove-date", date })} />
                            ))}
                    </Records>
                    {untimed.length > 0 && (
                        <Records title="Sessões sem tempo registrado" empty="">
                            {[...untimed].reverse().map((play) => (
                                <li key={play.id} className="flex items-center gap-2 text-sm">
                                    <span className="min-w-0 flex-1">
                                        <span className="block break-words text-white/90">{play.title}</span>
                                        <span className="block text-xs text-white/50">Jogada em {playDate(play.startedAt, play.when, day)}</span>
                                    </span>
                                    {editable && (
                                        <Button size="sm" variant="ghost" aria-label={`Informar o tempo de ${play.title}`} onClick={() => ask({ type: "span", playId: play.id })}>
                                            Informar
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </Records>
                    )}
                </div>
            </div>
            {dialog?.type === "calendar" && <CalendarEditor onClose={close} />}
            {dialog?.type === "span" && <SpanDialog span={dialog.span} playId={dialog.playId} onClose={close} />}
            {dialog?.type === "date" && <DateDialog value={dialog.date} nodes={nodes} onClose={close} />}
            {dialog?.type === "remove-span" && (
                <ConfirmDialog open onOpenChange={(open) => !open && close()} title="Excluir este tempo?" description="A data da história volta, e os relógios que andaram por causa dele propõem o recuo." confirmLabel="Excluir" variant="destructive" pending={actions.pending} onConfirm={() => void actions.run({ method: "delete", path: `spans/${dialog.span.id}`, revision: dialog.span.revision }).then(close)} />
            )}
            {dialog?.type === "remove-date" && (
                <ConfirmDialog open onOpenChange={(open) => !open && close()} title={`Excluir a data “${dialog.date.title}”?`} description="Só a data sai. O que está no diário e no plano continua." confirmLabel="Excluir data" variant="destructive" pending={actions.pending} onConfirm={() => void actions.run({ method: "delete", path: `dates/${dialog.date.id}`, revision: dialog.date.revision }).then(close)} />
            )}
        </div>
    )
}

function Records({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
    return (
        <section aria-label={title} className="min-w-0 space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <h4 className="text-sm font-semibold text-white">{title}</h4>
            {children.length ? <ul className="max-h-96 space-y-3 overflow-y-auto">{children}</ul> : <p className="text-sm text-white/60">{empty}</p>}
        </section>
    )
}

function Record({ mark, title, text, extra, note, entryId, nodeId, onEdit, onRemove }: { mark: string; title: string; text: string; extra?: string | null; note: string; entryId: string | null; nodeId?: string | null; onEdit: () => void; onRemove: () => void }) {
    const { editable } = useArcs()
    return (
        <li data-mark={mark} className={cn(MARKED, "flex items-start gap-1 rounded-lg text-sm data-[marked]:ring-inset data-[marked]:p-2")}>
            <div className="min-w-0 flex-1 space-y-0.5">
                <p className="break-words text-white/90">{title}</p>
                <p className="text-xs text-white/60">{text}</p>
                {extra && <p className="text-xs text-white/50">{extra}</p>}
                {note && <p className="whitespace-pre-line break-words text-xs text-white/60">{note}</p>}
                {entryId && <EntryRef id={entryId} />}
                {nodeId && <PlanRef id={nodeId} />}
            </div>
            {editable && (
                <>
                    <Button size="icon" variant="ghost" aria-label={`Editar ${title}`} onClick={onEdit}>
                        <Pencil aria-hidden />
                    </Button>
                    <Button size="icon" variant="ghost" aria-label={`Excluir ${title}`} onClick={onRemove}>
                        <Trash2 aria-hidden />
                    </Button>
                </>
            )}
        </li>
    )
}

/** A data da história e, à parte, o dia em que a sessão foi jogada no nosso mundo. */
function SpanRow({ span, onEdit, onRemove }: { span: SpanDto; onEdit: () => void; onRemove: () => void }) {
    const { data, date } = useArcs()
    const play = data.plays.find((row) => row.id === span.playId)
    const route = data.routes.find((row) => row.id === span.routeId)
    const text = span.hours === null ? "Não se sabe quanto tempo passou" : `${span.certainty === "approximate" ? "Cerca de " : ""}${durationText(span.hours)}, até ${date(span.to)}`
    const extra = [span.title || play ? SPAN_KIND_LABELS[span.kind] : null, route && `Trajeto: ${route.name}`, play && `Jogada em ${playDate(play.startedAt, play.when, day)}`].filter(Boolean).join(" · ")
    return <Record mark={markOf("span", span.id)} title={spanTitle(span, data.plays)} text={text} extra={extra} note={span.note} entryId={span.entryId} onEdit={onEdit} onRemove={onRemove} />
}

function Month({ calendar }: { calendar: StoryCalendar }) {
    const { data, arcs } = useArcs()
    const today = momentOf(calendar, data.now)
    const [at, setAt] = useState({ year: today.year, period: today.period })
    const [picked, pick] = useState<number | null>(null)
    const items = useMemo(() => agendaOf(data), [data])
    const { lead, days } = useMemo(() => monthOf(calendar, at, items, data.now), [calendar, at, items, data.now])
    const period = calendar.periods[at.period]!
    const columns = period.loose || !calendar.weekdays.length ? 7 : calendar.weekdays.length
    const step = (by: 1 | -1) => {
        setAt((now) => stepPeriod(calendar, now, by))
        pick(null)
    }
    const listed = picked === null ? [...new Set(days.flatMap((row) => row.items))] : (days[picked - 1]?.items ?? [])
    return (
        <section aria-label="Calendário" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center gap-2">
                <Button size="icon" variant="ghost" aria-label="Mês anterior" onClick={() => step(-1)}>
                    <ChevronLeft aria-hidden />
                </Button>
                <h4 aria-live="polite" className="min-w-0 flex-1 text-center text-sm font-semibold text-white">
                    {period.name}, {at.year} {calendar.era}
                </h4>
                <Button size="icon" variant="ghost" aria-label="Próximo mês" onClick={() => step(1)}>
                    <ChevronRight aria-hidden />
                </Button>
                {(at.year !== today.year || at.period !== today.period) && (
                    <Button size="sm" variant="ghost" onClick={() => setAt({ year: today.year, period: today.period })}>
                        Data atual
                    </Button>
                )}
            </div>
            <div className="overflow-x-auto pb-1">
                <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(2.25rem, 1fr))` }}>
                    {!period.loose &&
                        calendar.weekdays.map((name, i) => (
                            <span key={i} title={name} className="truncate text-center text-xs text-white/50">
                                {name.slice(0, 3)}
                            </span>
                        ))}
                    {Array.from({ length: lead }, (_, i) => (
                        <span key={i} aria-hidden />
                    ))}
                    {days.map((row) => (
                        <button
                            key={row.day}
                            type="button"
                            aria-pressed={picked === row.day}
                            aria-current={row.now ? "date" : undefined}
                            aria-label={`${row.day}${row.now ? ", data atual" : ""}${row.items.length ? `, ${row.items.map((item) => item.title).join(", ")}` : ""}`}
                            onClick={() => pick(picked === row.day ? null : row.day)}
                            className={cn("flex min-h-11 flex-col items-center gap-1 rounded-lg border p-1 text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", row.now ? "border-primary bg-primary/20 font-semibold text-white" : "border-white/5 text-white/70 hover:bg-white/[0.06]", picked === row.day && "ring-2 ring-primary")}
                        >
                            {row.day}
                            <span className="flex gap-0.5" aria-hidden>
                                {row.items.slice(0, 4).map((item) => (
                                    <span key={item.id} className={cn("size-1.5 rounded-full", KIND_TONE[item.kind])} />
                                ))}
                            </span>
                        </button>
                    ))}
                </div>
            </div>
            <ul className="space-y-1.5 text-xs" aria-label={picked === null ? "Neste mês" : `No dia ${picked}`}>
                {listed.map((item) => (
                    <li key={item.id} className="flex items-start gap-2 text-white/80">
                        <span aria-hidden className={cn("mt-1 size-2 shrink-0 rounded-full", KIND_TONE[item.kind])} />
                        <span className="min-w-0 break-words">
                            {item.title} <span className="text-white/50">· {[KIND_TEXT[item.kind], item.arcId && arcs.get(item.arcId)?.title, certainDate(calendar, item.from, item.to === item.from ? null : item.to, item.certainty)].filter(Boolean).join(" · ")}</span>
                            {item.entryId && <EntryRef id={item.entryId} />}
                            {item.nodeId && <PlanRef id={item.nodeId} />}
                        </span>
                    </li>
                ))}
                {!listed.length && <li className="text-white/50">{picked === null ? "Nada marcado neste mês." : "Nada marcado neste dia."}</li>}
            </ul>
        </section>
    )
}
