"use client"

import { useRef, useState, type ReactNode } from "react"
import { Hourglass } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { durationText } from "../../../chapters/view"
import { budgetOf, fitOf, partTime, samePlayTime, timeText, unknownText, type FitResult, type PlayTime, type TimedPart } from "../../../format/budget"
import { ENDING_OUTCOME_LABELS, type EndingOutcome } from "../../../plan/constants"
import { MILESTONE_BEAT_LABELS, type MilestoneBeat } from "../../../structure/constants"
import { DurationBar } from "../chapters/SessionBoard"
import { ShowMore, useShown } from "../structure/ShowMore"
import { FitOptions } from "./FitOptions"

export interface BudgetRow extends TimedPart {
    beat: MilestoneBeat | null
    /** Lugares diferentes dos materiais de onde veio. */
    sources: number
    /** O mestre ainda pode tirar ou mudar a prioridade daqui. */
    movable: boolean
}
const PAGE = 12

function fitText({ fit, over, left, missing }: FitResult, empty: boolean): string {
    switch (fit) {
        case "over":
            return `Passa ${durationText(over)}`
        case "spare":
            return `Sobra ${durationText(left)}`
        case "fits":
            return "Cabe no tempo"
        case "incomplete":
            return empty ? "Nada para somar ainda" : missing.length === 1 ? "Falta estimar 1 parte" : `Falta estimar ${missing.length} partes`
        case "unknown":
            return "Não dá para saber"
    }
}

/**
 * O tempo da one-shot contra o que o grupo tem (DND-169), na estrutura e no capítulo. A soma se refaz na hora, sem chamar a IA. Só o
 * essencial conta como excedente, e não caber avisa sem impedir nada.
 */
export function BudgetPanel({ title, hint, rows, time, total, slack, lacking, source, editable, busy, selected, reserveLabel = "Reservar", notice, onOpen, onTime, onDefer, onReserve, children }: {
    title: string
    hint?: ReactNode
    rows: readonly BudgetRow[]
    /** O tempo de jogo da aventura inteira. */
    time: PlayTime
    /** O que cabe aqui, sem a folga, e a folga de todas as sessões. */
    total: number | null
    slack: number | null
    lacking: { beats: readonly MilestoneBeat[]; outcomes: readonly EndingOutcome[] }
    /** No modo Fiel, o que falta não foi inventado. */
    source: boolean
    editable: boolean
    busy: boolean
    selected: string | null
    /** O que acontece com o que sai: a estrutura guarda, o capítulo só tira. */
    reserveLabel?: string
    notice?: ReactNode
    onOpen: (id: string) => void
    onTime: (time: { sessions: number; minutes: number }) => Promise<unknown>
    onDefer: (id: string) => Promise<unknown>
    onReserve: (id: string) => Promise<unknown>
    children?: ReactNode
}) {
    const [choosing, setChoosing] = useState(false)
    const status = useRef<HTMLParagraphElement>(null)
    const { shown, left, more } = useShown(rows, PAGE, rows.findIndex((row) => row.id === selected))
    const result = fitOf(rows, total)
    const known = time.minutes !== null
    // Num capítulo, o tempo novo também precisa cobrir o que os outros usam.
    const needed = result.required + Math.max(0, (budgetOf(time).total ?? 0) - (total ?? 0))
    // O botão usado sai da tela com a mudança: o foco vai para a conta nova.
    const act = async (run: Promise<unknown>) => {
        await run
        status.current?.focus({ preventScroll: true })
    }
    const missing = [...lacking.beats.map((beat) => MILESTONE_BEAT_LABELS[beat].toLowerCase()), ...lacking.outcomes.map((outcome) => `desfecho de ${ENDING_OUTCOME_LABELS[outcome].toLowerCase()}`)]
    return (
        <section aria-label={title} data-testid="budget-panel" data-fit={result.fit} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h4 className="mr-auto flex items-center gap-2 font-semibold text-white">
                    <Hourglass className="size-4 text-primary" aria-hidden /> {title}
                </h4>
                <p ref={status} role="status" tabIndex={-1} className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary/60", result.fit === "over" ? "border-amber-400/40 bg-amber-500/10 text-amber-100" : result.fit === "fits" ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-100" : "border-white/20 text-white/75")}>
                    {fitText(result, !rows.length)}
                </p>
            </header>
            {notice}
            {hint && <p className="text-xs text-white/60">{hint}</p>}
            {total === null ? <p className="text-sm text-white/75">{unknownText(time)}</p> : <DurationBar minutes={result.required} target={total} slack={slack ?? 0} optional={result.optional} />}
            {result.fit === "spare" && <p className="text-xs text-white/60">A aventura pode acabar cedo. Aumente os minutos do que merece mais mesa, traga algo reservado ou jogue menos tempo.</p>}
            {rows.length > 0 ? (
                <ul aria-label="Partes da aventura" className="divide-y divide-white/10">
                    {shown.map((row) => (
                        <li key={row.id} className="py-1">
                            <button type="button" data-budget-row={row.id} aria-current={selected === row.id || undefined} onClick={() => onOpen(row.id)} className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none pointer-coarse:min-h-11", selected === row.id && "bg-white/10")}>
                                <span aria-hidden className={cn("size-2 shrink-0 rounded-full", row.required ? "bg-primary" : "border border-primary")} />
                                <span className="min-w-0 flex-1 basis-40 break-words text-white">
                                    {row.title} {row.beat && <span className="text-xs text-white/50">· {MILESTONE_BEAT_LABELS[row.beat]}</span>}
                                </span>
                                <span className={cn("text-xs", row.minutes === null ? "text-amber-200" : "text-white/75")}>{partTime(row.minutes, known)}</span>
                                <span className="text-xs text-white/60">{row.required ? "Essencial" : "Se der tempo"}</span>
                                {row.sources > 0 && <span className="text-xs text-white/50">{row.sources === 1 ? "1 fonte" : `${row.sources} fontes`}</span>}
                            </button>
                            {choosing && editable && row.movable && (
                                <div className="flex flex-wrap gap-1.5 pb-1 pl-7">
                                    {row.required && (
                                        <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Deixar “${row.title}” para se der tempo`} onClick={() => void act(onDefer(row.id))}>
                                            Só se der tempo
                                        </Button>
                                    )}
                                    <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`${reserveLabel}: “${row.title}”`} onClick={() => void act(onReserve(row.id))}>
                                        {reserveLabel}
                                    </Button>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-sm text-white/60">Nenhuma parte com tempo nesta proposta. Atualize a proposta para a IA estimar.</p>
            )}
            <ShowMore left={left} onClick={more} />
            {result.fit === "over" && editable ? (
                <FitOptions time={time} required={needed} choosing={choosing} busy={busy} onTime={(next) => void act(onTime(next))} onChoosing={setChoosing} />
            ) : (
                choosing && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setChoosing(false)}>
                        Terminar de escolher
                    </Button>
                )
            )}
            {missing.length > 0 && (
                <p className="text-xs text-amber-200">
                    {source ? "A fonte não traz" : "Falta na proposta"}: {missing.join(", ")}.
                </p>
            )}
            {children}
        </section>
    )
}

/** Quando o previsto da campanha já não é o que valia ao preparar. Recalcular não usa a IA; atualizar mostra o custo antes. */
export function StaleTime({ made, compared, planned, oneShot, busy, onRecalculate, onUpdate }: { made: PlayTime; compared: PlayTime; planned: PlayTime; oneShot: boolean; busy: boolean; onRecalculate: () => void; onUpdate: () => void }) {
    if (oneShot && samePlayTime(made, planned) && samePlayTime(compared, planned)) return null
    const text = (time: PlayTime) => timeText(time) ?? "um tempo que não foi dito"
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
            <p className="mr-auto min-w-0">
                Esta proposta foi feita para {text(made)}. {oneShot ? !samePlayTime(compared, planned) && `O previsto da campanha agora é ${text(planned)}.` : "A campanha não é mais uma one-shot."}
            </p>
            {oneShot && !samePlayTime(compared, planned) && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRecalculate}>
                    Recalcular sem IA
                </Button>
            )}
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onUpdate}>
                Atualizar a proposta
            </Button>
        </div>
    )
}

/** Proposta de antes de a conta de tempo existir. */
export function NoTime({ busy, onUpdate }: { busy: boolean; onUpdate: () => void }) {
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/75">
            <p className="mr-auto min-w-0">Esta proposta não considerou o tempo de jogo da one-shot. Atualize para a IA estimar cada parte.</p>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onUpdate}>
                Atualizar a proposta
            </Button>
        </div>
    )
}
