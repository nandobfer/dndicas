"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { CircleAlert, CircleStop, ClipboardCheck, CloudOff, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { PlayDto, PlaysDto } from "../../play/dto"
import type { PlayQueue } from "../../play/queue"
import { playOf } from "../../play/when"
import { elapsed, type ShieldTarget } from "../../play/view"
import type { SetShield } from "../../hooks/useShieldState"
import { campaignRoutes } from "../../routes"
import { ClosingDialog } from "../closing/ClosingDialog"
import { plural, shortDate } from "../preparation/materials/materials-ui"

const dateOf = (at: number) => shortDate(new Date(at).toISOString())

/** O que se conduz: a partida em andamento, uma encerrada ou uma sessão do plano. */
export function ShieldPicker({ list, target, set }: { list: PlaysDto; target: ShieldTarget | null; set: SetShield }) {
    const { open, past, sessions } = list
    return (
        <Select
            value={target ? `${target.type}:${target.id}` : ""}
            onValueChange={(value) => {
                const [type, id] = value.split(":") as [ShieldTarget["type"], string]
                set({ playId: type === "play" && id !== open?.id ? id : null, sessionId: type === "session" ? id : null, sceneId: null })
            }}
        >
            <SelectTrigger aria-label="Sessão ou partida">
                <SelectValue placeholder="Escolha uma sessão" />
            </SelectTrigger>
            <SelectContent>
                {open && <SelectItem value={`play:${open.id}`}>{`${open.title} · em andamento`}</SelectItem>}
                {sessions
                    .filter((session) => session.id !== open?.sessionId)
                    .map((session) => (
                        <SelectItem key={session.id} value={`session:${session.id}`}>{`${session.title} · ${session.written ? plural(session.scenes, ["cena", "cenas"]) : "sem roteiro"}`}</SelectItem>
                    ))}
                {past.map((play) => (
                    <SelectItem key={play.id} value={`play:${play.id}`}>{`${play.title} · ${playOf("partida", play.startedAt, play.when, dateOf)}`}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

function Clock({ since }: { since: number }) {
    const [now, tick] = useState(() => Date.now())
    useEffect(() => {
        const timer = setInterval(() => tick(Date.now()), 30_000)
        return () => clearInterval(timer)
    }, [])
    return <>{elapsed(now - since)}</>
}

/** A partida e a gravação, uma em cada linha: encerrar uma não encerra a outra. */
export function PlayStatus({ campaignId, dto, busy, unsent, paused, onEnding }: { campaignId: string; dto: PlayDto; busy: boolean; /** Encerrada, a partida não aceita mais marcas: o que falta salvar vai antes. */ unsent: boolean; paused: boolean; onEnding: () => void }) {
    const [ending, end] = useState(false)
    const { play, recordings } = dto
    const live = recordings.some((recording) => !recording.endedAt)
    return (
        <div className="flex items-start gap-2 text-xs text-white/70">
            <div className="mr-auto min-w-0 space-y-0.5">
                <p>
                    <span className="font-semibold text-white">Partida:</span> {play.status === "open" ? <>em andamento há <Clock since={play.startedAt} /></> : play.when ? playOf("jogada", play.startedAt, play.when, dateOf) : `encerrada em ${dateOf(play.endedAt ?? play.startedAt)}`}
                </p>
                <p>
                    <span className="font-semibold text-white">Gravação:</span> {live ? <span className="text-red-300">em andamento</span> : recordings.length ? plural(recordings.length, ["vinculada", "vinculadas"]) : "nenhuma"}
                </p>
            </div>
            {play.status === "open" && dto.canEdit && (
                <Button size="sm" variant="ghost" disabled={busy || paused || unsent} onClick={() => {
                        onEnding()
                        end(true)
                    }}>
                    <CircleStop aria-hidden /> Encerrar
                </Button>
            )}
            {play.status === "closed" && (
                <Button size="sm" variant="ghost" asChild>
                    <Link href={campaignRoutes.analysis(campaignId, play.id)} target="_blank" rel="noreferrer">
                        <ClipboardCheck aria-hidden /> Revisar
                    </Link>
                </Button>
            )}
            {ending && <ClosingDialog campaignId={campaignId} playId={play.id} newTab ending onClose={() => end(false)} />}
        </div>
    )
}

/** O que ainda não chegou ao servidor. */
export function SaveStatus({ queue, waiting, retry }: { queue: PlayQueue; waiting: boolean; retry: () => void }) {
    const count = queue.pending.length
    return (
        <div role="status" className="empty:hidden">
            {count > 0 && waiting ? (
                <p className="flex items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                    <CloudOff className="size-4 shrink-0" aria-hidden />
                    <span className="mr-auto min-w-0">
                        Aguardando conexão: {plural(count, ["alteração", "alterações"])} por salvar. Continue usando e não feche esta aba do navegador.
                    </span>
                    <Button size="sm" variant="ghost" className="shrink-0" onClick={retry}>
                        Tentar agora
                    </Button>
                </p>
            ) : count > 0 ? (
                <p className="flex items-center gap-1.5 text-xs text-white/60">
                    <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Salvando…
                </p>
            ) : null}
        </div>
    )
}

/** O que outra janela mudou antes: o mestre decide, e o texto dele não se perde. */
export function RefusedList({ items }: { items: { operation: string; text: string; reason: string; again: (() => void) | null; discard: () => void }[] }) {
    if (!items.length) return null
    return (
        <ul aria-label="Não foi salvo" className="space-y-2">
            {items.map((item) => (
                <li key={item.operation} role="alert" className="space-y-2 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-50">
                    <p className="flex items-start gap-2">
                        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 whitespace-pre-line break-words">{item.text}</span>
                    </p>
                    <p className="text-xs text-red-100/80">{item.reason}</p>
                    <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={item.discard}>
                            Descartar
                        </Button>
                        {item.again && (
                            <Button size="sm" variant="outline" onClick={item.again}>
                                Aplicar mesmo assim
                            </Button>
                        )}
                    </div>
                </li>
            ))}
        </ul>
    )
}
