"use client"

import { Fragment, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, Combine, Flag, GripVertical, PencilLine, Scissors } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { durationText } from "../../../chapters/view"
import { SESSION_SIZE_LABELS, type SessionSize } from "../../../plan/constants"

export interface BoardSession {
    id: string
    title: string
    summary: string
    minutes: number | null
    size: SessionSize | null
    /** Quanto de `minutes` só entra se der tempo. */
    optional?: number
    covers: { id: string; title: string; minutes: number | null; milestone: boolean; required?: boolean }[]
    /** Já aconteceu ou está acontecendo: não muda mais de lugar nem de tamanho. */
    fixed?: boolean
}

export interface SessionBoardProps {
    sessions: readonly BoardSession[]
    /** Quanto o grupo joga; nulo quando o mestre não disse. */
    target: number | null
    /** Folga de cada sessão de uma one-shot; `target` continua sendo a duração inteira. */
    slack?: number
    editable: boolean
    busy: boolean
    /** Cada ação diz se deu certo. */
    onMerge: (id: string) => Promise<boolean>
    onSplit: (id: string, at: number) => Promise<boolean>
    onMove: (id: string, index: number) => Promise<boolean>
    onOpen: (id: string) => void
    onEdit: (id: string) => void
}

/**
 * Quanto a sessão deve durar perto do que o grupo joga. Com `slack` (one-shot, DND-169), `target` já é o que cabe sem a folga, e
 * `minutes`, só o essencial: o que entra se der tempo (`optional`) aparece mais claro e não conta como excedente.
 */
export function DurationBar({ minutes, target, slack, optional = 0 }: { minutes: number; target: number; slack?: number; optional?: number }) {
    const scale = Math.max(minutes + optional, target + (slack ?? 0)) * 1.1
    const over = slack === undefined ? minutes > target * 1.25 : minutes > target
    const at = (value: number) => `${(value / scale) * 100}%`
    return (
        <div className="space-y-1">
            <p className={cn("text-xs", over ? "text-amber-200" : "text-white/70")}>
                {slack === undefined ? "Cerca de" : "Essencial"} {durationText(minutes)}{" "}
                <span className="text-white/50">
                    para {durationText(target)}
                    {slack !== undefined && ` + ${durationText(slack)} de folga`}
                </span>
            </p>
            <div aria-hidden className="relative h-2 rounded-full bg-white/10">
                {slack !== undefined && <span className="absolute inset-y-0 bg-white/15" style={{ left: at(target), width: at(slack) }} />}
                {optional > 0 && <span className="absolute inset-y-0 left-0 rounded-full bg-primary/35 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: at(minutes + optional) }} />}
                <div className={cn("relative h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none", over ? "bg-amber-400" : "bg-primary")} style={{ width: at(minutes) }} />
                <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-white" style={{ left: at(target) }} />
            </div>
            {optional > 0 && <p className="text-xs text-white/50">Se der tempo: {durationText(optional)}</p>}
        </div>
    )
}

/**
 * As sessões lado a lado, ou empilhadas quando não cabem. Unir fica entre duas sessões, e dividir entre duas partes; arrastar é só
 * um atalho para os botões de mover.
 */
export function SessionBoard({ sessions, target, slack, editable, busy, onMerge, onSplit, onMove, onOpen, onEdit }: SessionBoardProps) {
    const root = useRef<HTMLOListElement>(null)
    const [dragging, setDragging] = useState<string | null>(null)
    const [over, setOver] = useState<string | null>(null)
    const [spoken, say] = useState("")
    /** O botão usado pode sumir ou mudar de lugar: o foco fica na sessão. */
    const act = async (id: string, done: string, action: () => Promise<boolean>) => {
        if (busy || !(await action())) return
        say(done)
        requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-session="${id}"]`)?.focus({ preventScroll: true }))
    }
    const move = (session: BoardSession, index: number) => act(session.id, `“${session.title}” agora é a sessão ${index + 1} de ${sessions.length}.`, () => onMove(session.id, index))
    const drop = (at: number) => {
        const session = sessions.find((row) => row.id === dragging)
        setDragging(null)
        setOver(null)
        if (session && !sessions[at]!.fixed && sessions.indexOf(session) !== at) void move(session, at)
    }
    return (
        <div className="@container">
            <ol ref={root} aria-label="Sessões" className="flex flex-col gap-2 @3xl:flex-row @3xl:items-stretch @3xl:gap-1 @3xl:overflow-x-auto @3xl:pb-2">
                {sessions.map((session, i) => {
                    const next = sessions[i + 1]
                    const free = editable && !session.fixed
                    return (
                        <Fragment key={session.id}>
                            <li
                                data-session={session.id}
                                tabIndex={-1}
                                aria-label={`Sessão ${i + 1}: ${session.title}`}
                                className={cn("flex min-w-0 flex-1 flex-col gap-3 rounded-xl border bg-white/[0.03] p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/60 @3xl:min-w-60", over === session.id && dragging !== session.id ? "border-primary" : "border-white/10", dragging === session.id && "opacity-50")}
                                onDragOver={(event) => {
                                    if (!dragging || session.fixed) return
                                    event.preventDefault()
                                    if (over !== session.id) setOver(session.id)
                                }}
                                onDrop={(event) => {
                                    if (!dragging) return
                                    event.preventDefault()
                                    drop(i)
                                }}
                            >
                                <div className="flex items-start gap-1">
                                    {free && sessions.length > 1 && (
                                        <span
                                            aria-hidden
                                            draggable={!busy}
                                            className="-ml-1 mt-0.5 cursor-grab text-white/40 hover:text-white pointer-coarse:hidden"
                                            onDragStart={(event) => {
                                                event.dataTransfer.effectAllowed = "move"
                                                event.dataTransfer.setData("text/plain", session.id)
                                                setDragging(session.id)
                                            }}
                                            onDragEnd={() => {
                                                setDragging(null)
                                                setOver(null)
                                            }}
                                        >
                                            <GripVertical className="size-4" />
                                        </span>
                                    )}
                                    <div className="min-w-0 flex-1">
                                        <p className="text-xs text-white/50">
                                            Sessão {i + 1}
                                            {session.fixed && " · já aconteceu ou está em jogo"}
                                        </p>
                                        <h4 className="break-words font-semibold text-white">{session.title}</h4>
                                    </div>
                                    {free && (
                                        <span className="flex shrink-0">
                                            {i > 0 && !sessions[i - 1]!.fixed && (
                                                <Button type="button" size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Mover “${session.title}” para antes`} disabled={busy} onClick={() => void move(session, i - 1)}>
                                                    <ArrowLeft className="rotate-90 @3xl:rotate-0" aria-hidden />
                                                </Button>
                                            )}
                                            {next && !next.fixed && (
                                                <Button type="button" size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Mover “${session.title}” para depois`} disabled={busy} onClick={() => void move(session, i + 1)}>
                                                    <ArrowRight className="rotate-90 @3xl:rotate-0" aria-hidden />
                                                </Button>
                                            )}
                                            <Button type="button" size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Editar “${session.title}”`} disabled={busy} onClick={() => onEdit(session.id)}>
                                                <PencilLine aria-hidden />
                                            </Button>
                                        </span>
                                    )}
                                </div>
                                {session.summary && <p className="line-clamp-4 break-words text-xs leading-relaxed text-white/70">{session.summary}</p>}
                                {session.minutes !== null && target !== null ? <DurationBar minutes={session.minutes - (session.optional ?? 0)} optional={session.optional} target={target - (slack ?? 0)} slack={slack} /> : session.size && <p className="text-xs text-white/70">Sessão {SESSION_SIZE_LABELS[session.size].toLowerCase()}</p>}
                                <ul aria-label={`O que há em “${session.title}”`} className="text-xs">
                                    {session.covers.map((unit, at) => (
                                        <li key={unit.id}>
                                            {at > 0 && (
                                                <div className="flex min-h-2 items-center gap-1">
                                                    <span aria-hidden className="h-px flex-1 bg-white/10" />
                                                    {free && (
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            aria-label={`Dividir aqui, antes de “${unit.title}”`}
                                                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-white/50 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50 pointer-coarse:min-h-9"
                                                            onClick={() => void act(session.id, `“${session.title}” foi dividida em duas.`, () => onSplit(session.id, at))}
                                                        >
                                                            <Scissors className="size-3" aria-hidden /> Dividir aqui
                                                        </button>
                                                    )}
                                                    <span aria-hidden className="h-px flex-1 bg-white/10" />
                                                </div>
                                            )}
                                            <button type="button" onClick={() => onOpen(unit.id)} className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-white/85 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-9">
                                                {unit.milestone ? <Flag className="size-3 shrink-0 text-primary" aria-label="Marco" /> : <span aria-hidden className="mx-[3px] size-1.5 shrink-0 rounded-full bg-white/50" />}
                                                <span className="min-w-0 flex-1 break-words">
                                                    {unit.title}
                                                    {unit.required === false && <span className="text-white/50"> · se der tempo</span>}
                                                </span>
                                                {unit.minutes !== null && target !== null && <span className="shrink-0 text-white/50">{durationText(unit.minutes)}</span>}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </li>
                            {next && free && !next.fixed && (
                                <li className="flex shrink-0 items-center justify-center">
                                    <Button type="button" size="sm" variant="ghost" className="@3xl:h-auto @3xl:flex-col @3xl:px-1.5 @3xl:py-2 @3xl:text-xs" aria-label={`Unir “${session.title}” com “${next.title}”`} disabled={busy} onClick={() => void act(session.id, `“${session.title}” agora inclui “${next.title}”.`, () => onMerge(session.id))}>
                                        <Combine aria-hidden /> Unir
                                    </Button>
                                </li>
                            )}
                        </Fragment>
                    )
                })}
            </ol>
            <p role="status" className="sr-only">
                {spoken}
            </p>
        </div>
    )
}
