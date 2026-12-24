"use client"

import type { ReactNode } from "react"
import { ArrowDown, ArrowUp, Check, CheckCheck, History, Lightbulb, MapPin, TriangleAlert } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { Button } from "@/components/ui/opex/button"
import { IconAction } from "@/components/ui/opex/icon-action"
import { cn } from "@/lib/utils"
import { HISTORY_ALERT_LABELS, HISTORY_ENTITIES, HISTORY_KIND_LABELS, HISTORY_LIMITS, isOpen } from "../../../history/constants"
import type { HistoryItemDto } from "../../../history/dto"
import { targetItem } from "../../../history/identity"
import { effective } from "../../../history/types"
import { asks, isBatchable, isUndecided } from "../../../history/view"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { plural } from "../materials/materials-ui"
import { usePreparationNavigation } from "../preparation-navigation"
import { Contradiction, HistoryTarget, NextContent, PointContent } from "./HistoryPanel"
import { card, CertaintyBadge, notice, OpenTitle, Prose, sessionDate, SourcesBadge, StatusBadge } from "./history-ui"
import { useHistory } from "./history-context"

const seen = ({ id, revision }: HistoryItemDto) => ({ id, revision })
const byOrder = (a: HistoryItemDto, b: HistoryItemDto) => effective(a).order - effective(b).order

function Badges({ item }: { item: HistoryItemDto }) {
    return (
        <span className="flex flex-wrap items-center gap-1.5">
            {item.kind !== "contradiction" && <CertaintyBadge item={item} />}
            <StatusBadge item={item} />
            <SourcesBadge sources={item.sources} />
        </span>
    )
}

function Card({ item, selected, meta, children, actions }: { item: HistoryItemDto; selected: boolean; meta?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
    return (
        <article className={cn(card(selected, item), "space-y-3 p-4")} data-item={item.id}>
            <header className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1 basis-48 space-y-0.5">
                    <OpenTitle item={item} />
                    {meta && <p className="text-xs text-white/60">{meta}</p>}
                </div>
                <Badges item={item} />
                {actions}
            </header>
            {children}
        </article>
    )
}

function Block({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
    return (
        <section aria-label={title} className="space-y-2">
            <h4 className="text-sm font-semibold text-white">
                {title} {count !== undefined && <span className="font-normal text-white/50">({count})</span>}
            </h4>
            {children}
        </section>
    )
}

export function DecisionsTab({ selected }: { selected: string | null }) {
    const { dto } = useHistory()
    const open = dto.items.filter(asks)
    const contradictions = open.filter((item) => item.kind === "contradiction")
    const who = open.filter((item) => item.kind !== "contradiction" && isOpen(item.status) && isUndecided(item) && !item.alerts.includes("hidden"))
    const updates = open.filter((item) => item.kind !== "contradiction" && item.update)
    const rest = open.filter((item) => item.kind !== "contradiction" && !who.includes(item) && !updates.includes(item))
    const solved = dto.items.filter((item) => item.kind === "contradiction" && !open.includes(item))
    return (
        <div className="space-y-5">
            {!open.length && <EmptyState card size="sm" icon={CheckCheck} title="Nada para decidir." description="O que falta revisar está nas outras abas." />}
            {contradictions.length > 0 && (
                <Block title="As fontes se contradizem" count={contradictions.length}>
                    {contradictions.map((item) => (
                        <Card key={item.id} item={item} selected={item.id === selected}>
                            {item.update ? <p className="text-sm text-white/70">As fontes mudaram depois da sua resposta. Abra para comparar.</p> : item.alerts.includes("hidden") ? <p className="text-xs text-amber-100">{HISTORY_ALERT_LABELS.hidden}</p> : <Contradiction item={item} />}
                        </Card>
                    ))}
                </Block>
            )}
            {who.length > 0 && (
                <Block title="É o mesmo que já existe?" count={who.length}>
                    {who.map((item) => (
                        <Card key={item.id} item={item} selected={item.id === selected} meta={HISTORY_KIND_LABELS[item.kind]}>
                            {effective(item).text && <Prose className="line-clamp-3">{effective(item).text}</Prose>}
                            {effective(item).reason && <p className="text-xs text-white/60">{effective(item).reason}</p>}
                            <HistoryTarget item={item} />
                        </Card>
                    ))}
                </Block>
            )}
            {updates.length > 0 && (
                <Block title="Mudou nas fontes" count={updates.length}>
                    {updates.map((item) => (
                        <Card key={item.id} item={item} selected={item.id === selected} meta={HISTORY_KIND_LABELS[item.kind]}>
                            <p className="text-sm text-white/70">Abra para comparar com o que você aprovou.</p>
                        </Card>
                    ))}
                </Block>
            )}
            {rest.length > 0 && (
                <Block title="Confira antes de aprovar" count={rest.length}>
                    {rest.map((item) => (
                        <Card key={item.id} item={item} selected={item.id === selected} meta={HISTORY_KIND_LABELS[item.kind]}>
                            {item.certainty === "unknown" && <p className="text-xs text-amber-100">Nenhuma das suas fontes diz isto.</p>}
                            {item.alerts.map((alert) => (
                                <p key={alert} className="text-xs text-amber-100">
                                    {HISTORY_ALERT_LABELS[alert]}
                                </p>
                            ))}
                        </Card>
                    ))}
                </Block>
            )}
            {solved.length > 0 && (
                <details className="rounded-2xl border border-white/10 p-3">
                    <summary className="cursor-pointer rounded text-sm text-white/75 outline-none focus-visible:ring-2 focus-visible:ring-primary/60">Contradições já respondidas ({solved.length})</summary>
                    <div className="space-y-2 pt-3">
                        {solved.map((item) => (
                            <Card key={item.id} item={item} selected={item.id === selected} />
                        ))}
                    </div>
                </details>
            )}
        </div>
    )
}

function EventRow({ item, selected }: { item: HistoryItemDto; selected: boolean }) {
    const { items } = useHistory()
    const { text, involved } = effective(item)
    const names = involved.flatMap((id) => (items.has(id) ? [effective(items.get(id)!).title] : []))
    return (
        <li className={cn("space-y-1.5 rounded-xl border p-3", selected ? "border-primary/60" : "border-white/10", item.status === "rejected" && "opacity-55")}>
            <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1 basis-40 text-sm">
                    <OpenTitle item={item} />
                </div>
                <Badges item={item} />
            </div>
            {text && <Prose className="line-clamp-3">{text}</Prose>}
            {names.length > 0 && <p className="text-xs text-white/60">Com {names.join(", ")}</p>}
        </li>
    )
}

export function SessionsTab({ selected }: { selected: string | null }) {
    const { dto, items, editable, actions, approve } = useHistory()
    const events = dto.items.filter((item) => item.kind === "event").sort(byOrder)
    const rejected = dto.items.filter((item) => item.kind === "session" && item.status === "rejected")
    const shown = dto.sessions.flatMap(({ id, off }) => (items.has(id) ? [{ item: items.get(id)!, off }] : []))
    const live = new Set(shown.map(({ item }) => item.id))
    const loose = events.filter((item) => !live.has(effective(item).session ?? ""))
    if (!shown.length && !events.length) return <EmptyState card size="sm" icon={History} title="Nenhuma sessão encontrada." description="As fontes escolhidas não contam nenhuma sessão." />
    const move = (item: HistoryItemDto, after: string | null) => void actions.command({ type: "move", item: seen(item), after })
    return (
        <div className="space-y-3">
            {shown.length > 0 && (
                <ol aria-label="Sessões em ordem" className="space-y-3">
                    {shown.map(({ item, off }, i) => {
                        const { text, when, node } = effective(item)
                        const mine = events.filter((event) => effective(event).session === item.id)
                        const ready = [item, ...mine].filter((row) => isBatchable(row, dto.items)).map((row) => row.id)
                        const fixed = when?.precision === "day" ? "A data exata já diz o lugar desta sessão. Mude a data para mudar a ordem." : null
                        const plan = dto.plan.nodes.find((row) => row.id === node)
                        return (
                            <li key={item.id}>
                                <Card
                                    item={item}
                                    selected={item.id === selected}
                                    meta={[`${i + 1}ª`, sessionDate(item, dto.sessions), plan && `No plano: ${plan.title}`].filter(Boolean).join(" · ")}
                                    actions={
                                        editable &&
                                        isOpen(item.status) && (
                                            <span className="flex">
                                                <IconAction icon={ArrowUp} label="Mover para antes" busy={actions.busy} disabledReason={i === 0 ? "Já é a primeira." : fixed} onClick={() => move(item, shown[i - 2]?.item.id ?? null)} />
                                                <IconAction icon={ArrowDown} label="Mover para depois" busy={actions.busy} disabledReason={i === shown.length - 1 ? "Já é a última." : fixed} onClick={() => move(item, shown[i + 1]!.item.id)} />
                                            </span>
                                        )
                                    }
                                >
                                    {off && !item.alerts.includes("date") && (
                                        <p className={notice}>
                                            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {HISTORY_ALERT_LABELS.date}
                                        </p>
                                    )}
                                    {text && <Prose className="line-clamp-4">{text}</Prose>}
                                    {mine.length > 0 && (
                                        <ul aria-label={`Acontecimentos de ${effective(item).title}`} className="space-y-2">
                                            {mine.map((event) => (
                                                <EventRow key={event.id} item={event} selected={event.id === selected} />
                                            ))}
                                        </ul>
                                    )}
                                    {editable && ready.length > 0 && (
                                        <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => approve(ready, true)}>
                                            <Check aria-hidden /> Aprovar desta sessão ({ready.length})
                                        </Button>
                                    )}
                                </Card>
                            </li>
                        )
                    })}
                </ol>
            )}
            {loose.length > 0 && (
                <Block title="Sem sessão definida" count={loose.length}>
                    <ul className="space-y-2">
                        {loose.map((event) => (
                            <EventRow key={event.id} item={event} selected={event.id === selected} />
                        ))}
                    </ul>
                </Block>
            )}
            {rejected.length > 0 && (
                <Block title="Sessões rejeitadas" count={rejected.length}>
                    {rejected.map((item) => (
                        <Card key={item.id} item={item} selected={item.id === selected} />
                    ))}
                </Block>
            )}
        </div>
    )
}

export function WhoTab({ selected }: { selected: string | null }) {
    const { dto, items } = useHistory()
    const all = dto.items.filter((item) => item.kind === "entity")
    if (!all.length) return <EmptyState card size="sm" icon={History} title="Ninguém foi citado." description="As fontes escolhidas não citam personagens, lugares ou objetos." />
    const linked = (item: HistoryItemDto) => {
        const other = items.get(targetItem(item.target) ?? "")
        if (other) return `É outro nome de ${effective(other).title}`
        const others = all.filter((row) => targetItem(row.target) === item.id && row.status !== "rejected").map((row) => effective(row).title)
        const record = item.target && item.target !== "new" ? dto.records.find((row) => row.id === item.target) : undefined
        return [item.target === null ? "Falta dizer quem é" : record ? (record.title === effective(item).title ? "Já está na campanha" : `Já está na campanha como ${record.title}`) : "Registro novo", others.length > 0 && `também citado como ${others.join(", ")}`].filter(Boolean).join(" · ")
    }
    return (
        <div className="space-y-5">
            {HISTORY_ENTITIES.map((kind) => {
                const rows = all.filter((item) => (effective(item).entity ?? "npc") === kind)
                return rows.length ? (
                    <Block key={kind} title={JOURNAL_ENTRY_KIND_LABELS[kind]} count={rows.length}>
                        {rows.map((item) => (
                            <Card key={item.id} item={item} selected={item.id === selected} meta={linked(item)}>
                                {effective(item).text && <Prose className="line-clamp-2">{effective(item).text}</Prose>}
                            </Card>
                        ))}
                    </Block>
                ) : null
            })}
        </div>
    )
}

export function PointTab({ selected }: { selected: string | null }) {
    const { dto, run, editable, actions } = useHistory()
    const navigation = usePreparationNavigation()
    const point = dto.items.find((item) => item.kind === "point")
    const suggestions = dto.items.filter((item) => item.kind === "next").reverse()
    const confirmed = point?.status === "approved"
    const waiting = suggestions.some((item) => isOpen(item.status))
    return (
        <div className="space-y-5">
            <Block title="Onde o grupo está">
                {point ? (
                    <Card item={point} selected={point.id === selected}>
                        <PointContent item={point} />
                    </Card>
                ) : (
                    <EmptyState card size="sm" icon={MapPin} title="Sem ponto atual." description="Atualize o histórico para montar o ponto atual." />
                )}
            </Block>
            <Block title="O que preparar a seguir">
                {suggestions.map((item) => (
                    <Card key={item.id} item={item} selected={item.id === selected} meta={effective(item).reason}>
                        <NextContent item={item} />
                        {effective(item).node && (
                            <Button size="sm" variant="outline" onClick={() => navigation?.go({ area: "sessoes", script: effective(item).node })}>
                                Abrir a sessão planejada
                            </Button>
                        )}
                    </Card>
                ))}
                {editable && !waiting && (
                    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-white/15 p-4">
                        <p className="min-w-0 flex-1 basis-56 text-sm text-white/70">{confirmed ? "A IA parte do ponto que você confirmou. Se já houver uma sessão planejada, ela só diz o que mudou." : "Confirme primeiro onde o grupo está. A sugestão parte desse ponto."}</p>
                        <Button size="sm" disabled={!confirmed || actions.busy || !dto.ai.available || run.state === "running"} onClick={() => void actions.future()}>
                            <Lightbulb aria-hidden /> Sugerir a próxima preparação
                        </Button>
                    </div>
                )}
            </Block>
        </div>
    )
}

/** O que pode entrar de uma vez: tem fonte, está decidido e não contradiz nada. */
export const readyIds = (items: readonly HistoryItemDto[]) => {
    const rank = { session: 0, entity: 1, event: 2, contradiction: 3, point: 4, next: 5 } as const
    const ready = items.filter((item) => item.kind !== "point" && isBatchable(item, items)).sort((a, b) => rank[a.kind] - rank[b.kind] || byOrder(a, b))
    return ready.slice(0, HISTORY_LIMITS.batch).map((item) => item.id)
}
export const gapsText = (gaps: readonly { title: string; parts: number }[]) => gaps.map((gap) => `${gap.title} (${plural(gap.parts, ["parte", "partes"])})`).join(", ")
