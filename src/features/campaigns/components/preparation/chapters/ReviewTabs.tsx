"use client"

import { useState, type ReactNode } from "react"
import { ArrowRight, Flag, SearchX, TriangleAlert, Users, Waypoints } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { SearchInput } from "@/components/ui/search-input"
import { cn } from "@/lib/utils"
import { CAST_KINDS, CHAPTER_LIMITS, CHAPTER_PART_LABELS, isCast, type CastKind } from "../../../chapters/constants"
import type { ChapterPartDto, ChaptersDto } from "../../../chapters/dto"
import { lackingParts, partNeeding, timedParts } from "../../../chapters/timing"
import { orderUnits, plannedSplit } from "../../../chapters/sessions"
import type { SessionOption } from "../../../chapters/types"
import { partKindLabel, partTitle } from "../../../chapters/view"
import { nameKey } from "../../../journal/aliases"
import { KIND_ICONS } from "../../../journal/entity-visuals"
import { PLAN_LIMITS, PLAN_SECTION_LABELS, PLAN_SECTIONS, type PlanSection } from "../../../plan/constants"
import { isEssentialBeat } from "../../../structure/constants"
import { plainText, sourceCount } from "../../../structure/view"
import { plural } from "../materials/materials-ui"
import { OriginSummary, ProposalMention, Segments, SegmentView } from "../structure/ProposalText"
import { CAST_GRID } from "../structure/StructureSkeletons"
import { useTimeline } from "../timeline/timeline-context"
import { useChapter } from "./chapter-context"
import { BudgetPanel, NoTime, StaleTime, type BudgetRow } from "../budget/BudgetPanel"
import { PacingFields } from "./PacingFields"
import { PartAlerts, PartBadge } from "./PartPanel"
import { SessionBoard, type BoardSession } from "./SessionBoard"

const byOrder = (a: ChapterPartDto, b: ChapterPartDto) => a.content.order - b.content.order
const opener = "min-w-0 break-words rounded text-left font-semibold text-white outline-none underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-primary/60"
const shell = (part: ChapterPartDto, selected: string | null) => cn("rounded-2xl border bg-white/[0.03]", selected === part.id ? "border-primary/60" : "border-white/10", (part.status === "rejected" || part.place === "removed") && "opacity-55")

function OpenPart({ part, label }: { part: ChapterPartDto; label?: string }) {
    const { open } = useChapter()
    return (
        <button type="button" data-part={part.id} className={opener} onClick={() => open(part.id)}>
            {label ?? partTitle(part)}
        </button>
    )
}

/** O marco que encerra uma situação: o que o grupo decide e o que muda em cada desfecho. */
function MilestoneCard({ part, selected }: { part: ChapterPartDto; selected: string | null }) {
    const { choices, consequences } = part.content
    const outcomes = [...choices, ...consequences]
    return (
        <article aria-label={`Marco: ${partTitle(part)}`} className={cn("space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-3", selected === part.id && "border-primary/70", (part.status === "rejected" || part.place === "removed") && "opacity-55")}>
            <header className="flex flex-wrap items-center gap-2 text-sm">
                <Flag className="size-4 shrink-0 text-primary" aria-hidden />
                <h5 className="mr-auto min-w-0">
                    <OpenPart part={part} />
                </h5>
                <PartBadge part={part} />
            </header>
            <Segments segments={part.content.segments} />
            {outcomes.length > 0 && (
                <div className="space-y-1.5 border-t border-white/10 pt-2">
                    <p className="text-xs font-semibold text-white/70">O que muda</p>
                    <ul className="space-y-2">
                        {outcomes.map((row) => (
                            <li key={row.id}>
                                <SegmentView segment={row} />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </article>
    )
}

function BlockCard({ part, selected, children }: { part: ChapterPartDto; selected: string | null; children?: ReactNode }) {
    const { open } = useChapter()
    const { ways } = part.content
    const named = Boolean(part.content.title)
    return (
        <article aria-label={partTitle(part)} className={cn("space-y-3 p-4", shell(part, selected))}>
            {named ? (
                <>
                    <header className="flex flex-wrap items-center gap-2">
                        <h4 className="mr-auto min-w-0">
                            <OpenPart part={part} />
                        </h4>
                        <PartBadge part={part} />
                    </header>
                    <PartAlerts part={part} />
                    <Segments segments={part.content.segments} />
                </>
            ) : (
                // Sem nome próprio (situação inicial, desfechos): o título da seção já diz o que é.
                <>
                    <PartAlerts part={part} />
                    <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                            <Segments segments={part.content.segments} />
                        </div>
                        <PartBadge part={part} />
                        <Button type="button" variant="ghost" size="sm" className="-my-1" data-part={part.id} aria-label={`Abrir ${partTitle(part)}`} onClick={() => open(part.id)}>
                            Abrir
                        </Button>
                    </div>
                </>
            )}
            {ways.length > 0 && (
                <div className="space-y-1.5 border-t border-white/10 pt-3">
                    <p className="text-xs font-semibold text-white/70">{part.section === "revelation" ? "Formas de descobrir" : "Abordagens possíveis"}</p>
                    <ul className="space-y-2">
                        {ways.map((way) => (
                            <li key={way.id} className="border-l-2 border-white/15 pl-3">
                                <SegmentView segment={way} />
                                {way.entry && !way.text.includes(way.entry) && (
                                    <span className="flex flex-wrap items-center gap-1 text-xs text-white/60">
                                        Por meio de <ProposalMention id={way.entry} />
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {children}
        </article>
    )
}

const TOLD = PLAN_SECTIONS.filter((section) => section !== "role")

export function SituationsTab({ selected }: { selected: string | null }) {
    const { dto } = useChapter()
    const milestones = dto.parts.filter((part) => part.kind === "milestone").sort(byOrder)
    const inSection = (section: PlanSection) => dto.parts.filter((part) => part.section === section).sort(byOrder)
    const known = new Set(inSection("situation").map((part) => part.id))
    const loose = milestones.filter((part) => !known.has(part.content.parent ?? ""))
    return (
        <div className="space-y-6">
            {(dto.gaps.length > 0 || dto.trimmed > 0) && (
                <section aria-label="O que ficou de fora" className="space-y-1 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <h4 className="flex items-center gap-2 font-semibold">
                        <TriangleAlert className="size-4 shrink-0" aria-hidden /> O que ficou de fora
                    </h4>
                    <ul className="list-disc pl-5">
                        {dto.gaps.map((gap) => (
                            <li key={gap.materialId}>
                                {gap.title}: {plural(gap.parts, ["página sem texto lido", "páginas sem texto lido"])}.
                            </li>
                        ))}
                        {dto.trimmed > 0 && <li>{plural(dto.trimmed, ["informação do trecho não coube", "informações do trecho não couberam"])} na proposta. Prepare de novo para usar todas.</li>}
                    </ul>
                </section>
            )}
            {TOLD.map((section) => {
                const parts = inSection(section)
                if (!parts.length) return null
                return (
                    <section key={section} aria-label={PLAN_SECTION_LABELS[section]} className="space-y-2">
                        <h3 className="text-sm font-semibold text-white/80">{PLAN_SECTION_LABELS[section]}</h3>
                        {parts.map((part) => (
                            <BlockCard key={part.id} part={part} selected={selected}>
                                {milestones
                                    .filter((row) => row.content.parent === part.id)
                                    .map((row) => (
                                        <MilestoneCard key={row.id} part={row} selected={selected} />
                                    ))}
                            </BlockCard>
                        ))}
                        {section === "situation" && loose.map((part) => <MilestoneCard key={part.id} part={part} selected={selected} />)}
                    </section>
                )
            })}
            {!known.size && loose.length > 0 && loose.map((part) => <MilestoneCard key={part.id} part={part} selected={selected} />)}
        </div>
    )
}

export function CastTab({ selected }: { selected: string | null }) {
    const { dto, open } = useChapter()
    const [kind, setKind] = useState<CastKind | "all">("all")
    const [term, setTerm] = useState("")
    const cast = dto.parts.filter((part) => isCast(part.kind)).sort((a, b) => CAST_KINDS.indexOf(a.kind as CastKind) - CAST_KINDS.indexOf(b.kind as CastKind) || byOrder(a, b))
    const roles = dto.parts.filter((part) => part.section === "role")
    const own = new Set(cast.map((part) => part.id))
    /** De quem já existe na campanha só o papel neste capítulo é novo. */
    const outside = roles.filter((part) => !own.has(part.content.entry ?? "")).sort(byOrder)
    const key = nameKey(term)
    const shown = cast.filter((part) => (kind === "all" || part.kind === kind) && (!key || [part.content.title, ...part.content.aliases].some((name) => nameKey(name).includes(key))))
    const options = [{ value: "all" as const, label: `Todos (${cast.length})` }, ...CAST_KINDS.flatMap((value) => (cast.some((part) => part.kind === value) ? [{ value, label: `${CHAPTER_PART_LABELS[value]} (${cast.filter((part) => part.kind === value).length})` }] : []))]
    if (!cast.length && !roles.length) return <EmptyState card size="sm" icon={Users} title="Ninguém no elenco deste capítulo." />
    return (
        <div className="space-y-5">
            {cast.length > 0 && (
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <GlassSelector size="sm" value={kind} options={options} onChange={(next) => setKind(next as CastKind | "all")} layoutId="chapter-cast-kind" />
                        <div className="w-full min-w-44 sm:w-60">
                            <SearchInput value={term} onChange={setTerm} debounceMs={150} placeholder="Buscar pelo nome..." aria-label="Buscar no elenco" />
                        </div>
                    </div>
                    {shown.length ? (
                        <ul className={CAST_GRID} aria-label="Elenco e pistas">
                            {shown.map((part) => {
                                const Icon = KIND_ICONS[part.kind as CastKind]
                                const role = roles.find((row) => row.content.entry === part.id && row.status !== "rejected")
                                return (
                                    <li key={part.id} className={cn("space-y-2 p-3", shell(part, selected))}>
                                        <div className="flex items-start gap-2">
                                            <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                                            <h4 className="min-w-0 flex-1 text-sm">
                                                <OpenPart part={part} />
                                                <span className="block text-xs font-normal text-white/50">{partKindLabel(part)}</span>
                                            </h4>
                                            <PartBadge part={part} />
                                        </div>
                                        <p className="line-clamp-3 text-xs leading-relaxed text-white/65">{plainText(part.content.segments) || "Sem texto."}</p>
                                        {role && (
                                            <button type="button" data-part={role.id} onClick={() => open(role.id)} className="block w-full rounded-lg border border-white/10 p-2 text-left text-xs text-white/75 outline-none hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/60">
                                                <span className="font-semibold text-white/80">Neste capítulo: </span>
                                                <span className="line-clamp-2">{plainText(role.content.segments)}</span>
                                            </button>
                                        )}
                                        <OriginSummary segments={part.content.motivation ? [...part.content.segments, part.content.motivation] : part.content.segments} />
                                    </li>
                                )
                            })}
                        </ul>
                    ) : (
                        <EmptyState
                            card
                            size="sm"
                            icon={SearchX}
                            title="Ninguém com estes filtros."
                            action={{
                                label: "Limpar filtros",
                                variant: "outline",
                                onClick: () => {
                                    setKind("all")
                                    setTerm("")
                                },
                            }}
                        />
                    )}
                </div>
            )}
            {outside.length > 0 && (
                <section aria-label="Quem já existe e aparece aqui" className="space-y-2">
                    <h3 className="text-sm font-semibold text-white/80">Quem já existe e aparece aqui</h3>
                    <p className="text-xs text-white/60">O registro não muda: só o papel neste capítulo é novo.</p>
                    <ul className={CAST_GRID}>
                        {outside.map((part) => (
                            <li key={part.id} className={cn("space-y-2 p-3 text-sm", shell(part, selected))}>
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="mr-auto min-w-0">{part.content.entry ? <ProposalMention id={part.content.entry} /> : "Sem registro ligado"}</span>
                                    <PartBadge part={part} />
                                </div>
                                <p className="line-clamp-3 text-xs leading-relaxed text-white/65">{plainText(part.content.segments)}</p>
                                <div className="text-xs">
                                    <OpenPart part={part} label="Abrir o papel dele" />
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    )
}

const ORIGINS: Record<SessionOption["origin"], string> = { suggested: "", current: "como está no plano", mine: "a sua" }

export function SessionsTab({ recent, planned, onPrepare }: Pick<ChaptersDto, "recent" | "planned"> & { onPrepare: () => void }) {
    const { dto, editable, running, busy, command, open } = useChapter()
    const { tree } = useTimeline()
    const [editing, setEditing] = useState<string | null>(null)
    const option = dto.options.find((row) => row.id === dto.chosen) ?? dto.options[0]
    const free = editable && !running
    const { minutes, pace } = dto.config
    const { oneShot } = dto
    const slack = oneShot && minutes !== null && oneShot.session !== null ? minutes - oneShot.session : undefined
    const kinds = new Map(dto.parts.map((part) => [part.id, part.kind]))
    const later = new Set(dto.parts.filter((part) => part.content.required === false).map((part) => part.id))
    const titles = new Map(dto.units.map((unit) => [unit.id, unit.title]))
    const sessions = (option?.sessions ?? []).map((session): BoardSession => {
        const estimate = dto.estimates[session.id]
        const spent = new Map(estimate?.covers.map((cover) => [cover.id, cover.minutes]))
        return {
            id: session.id,
            title: session.title,
            summary: session.summary,
            minutes: estimate?.minutes ?? null,
            size: estimate?.size ?? null,
            optional: session.covers.reduce((sum, id) => sum + (later.has(id) ? (spent.get(id) ?? 0) : 0), 0),
            covers: session.covers.map((id) => ({ id, title: titles.get(id) ?? tree.byId.get(id)?.title ?? "Situação", minutes: spent.get(id) ?? null, milestone: kinds.get(id) === "milestone", required: !later.has(id) })),
        }
    })
    const done = async (sent: ReturnType<typeof command>) => (await sent) === "saved"
    const edited = sessions.find((session) => session.id === editing)
    /** Na one-shot, a quantidade prevista vem primeiro, e a que o tempo pede, ao lado. */
    const originOf = (row: SessionOption) => (oneShot?.sessions && row.origin === "suggested" ? (row.sessions.length === oneShot.sessions ? "o previsto" : "pelo tempo estimado") : ORIGINS[row.origin])
    const split = oneShot?.sessions && dto.units.length ? { wanted: plural(oneShot.sessions, ["sessão", "sessões"]), ...plannedSplit(orderUnits(dto.units), oneShot.sessions) } : null
    const few =
        split?.short === "limit"
            ? `Cada capítulo tem até ${CHAPTER_LIMITS.sessions} sessões, e o previsto são ${split.wanted}.`
            : split?.short === "parts"
              ? `O previsto são ${split.wanted}, e só há ${plural(dto.units.length, ["parte", "partes"])} para dividir. Nada foi repartido à força.`
              : split?.short === "ending"
                ? `O previsto são ${split.wanted}, mas o fim da aventura começa cedo demais para isso: com o clímax e a conclusão juntos na última, dá para dividir em até ${split.count}. Escolha essa divisão, reparta as sessões do seu jeito ou mude o tempo de jogo.`
                : null
    return (
        <div className="space-y-4">
            {oneShot ? <ChapterBudget onPrepare={onPrepare} /> : dto.planning.format === "one_shot" && <NoTime busy={!free || busy} onUpdate={onPrepare} />}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                <PacingFields value={{ minutes, pace }} recent={recent} planned={planned} sessions={oneShot ? { value: oneShot.defaults.sessions, onChange: (sessions) => void command({ type: "pacing", pace, sessions }) } : undefined} disabled={!free || busy} onChange={(next) => void command({ type: "pacing", pace: next.pace, ...(oneShot && next.minutes === minutes ? {} : { minutes: next.minutes }) })} />
            </div>
            {few && <p className="text-xs text-amber-200">{few}</p>}
            {dto.options.length > 1 && (
                <OptionTabs
                    aria-label="Formas de dividir em sessões"
                    className="flex-wrap sm:flex-nowrap"
                    value={option!.id}
                    disabled={!free || busy}
                    options={dto.options.map((row) => ({ value: row.id, label: [plural(row.sessions.length, ["sessão", "sessões"]), originOf(row)].filter(Boolean).join(" · ") }))}
                    onChange={(id) => void command({ type: "choose", option: id })}
                />
            )}
            {sessions.length ? (
                <SessionBoard
                    sessions={sessions}
                    target={minutes}
                    slack={slack}
                    editable={free}
                    busy={busy}
                    onMerge={(id) => done(command({ type: "session-merge", id }))}
                    onSplit={(id, at) => done(command({ type: "session-split", id, at }))}
                    onMove={(id, index) => done(command({ type: "session-move", id, index }))}
                    onOpen={open}
                    onEdit={setEditing}
                />
            ) : (
                <EmptyState card size="sm" title={running ? "As sessões aparecem no fim da preparação." : "Não há situações nem marcos para dividir em sessões."} />
            )}
            {minutes !== null && sessions.length > 0 && <p className="text-xs text-white/50">Os tempos são estimativas: a mesa pode levar mais ou menos.</p>}
            {edited && <SessionDialog session={edited} pending={busy} onSave={(title, summary) => done(command({ type: "session-edit", id: edited.id, title, summary }))} onClose={() => setEditing(null)} />}
        </div>
    )
}

/** O tempo que cabe a este capítulo da one-shot (DND-169), no ritmo do grupo. */
function ChapterBudget({ onPrepare }: { onPrepare: () => void }) {
    const { dto, parts, editable, running, busy, command, open } = useChapter()
    const { config, planning } = dto
    const shot = dto.oneShot!
    const time = { sessions: shot.defaults.sessions, minutes: config.minutes }
    const free = editable && !running
    const alive = dto.parts.filter((part) => part.status !== "rejected")
    const rows = timedParts(dto.units, dto.parts, config.pace).map((row): BudgetRow => {
        const part = parts.get(row.id)
        return { ...row, beat: part?.content.beat ?? null, sources: part ? sourceCount(part.content.segments) : 0, movable: part?.status === "pending" && !isEssentialBeat(part.content.beat) && partNeeding(alive, row.id) === null }
    })
    return (
        <BudgetPanel
            title="Duração do capítulo"
            hint={shot.total !== null && !(dto.ends.first && dto.ends.last) ? "O tempo da aventura, menos o que os outros capítulos já usam." : undefined}
            rows={rows}
            time={time}
            total={shot.total}
            slack={shot.session !== null && shot.sessions !== null ? (config.minutes! - shot.session) * shot.sessions : null}
            lacking={lackingParts(dto.parts, dto.ends)}
            source={config.freedom === "faithful"}
            editable={free}
            busy={busy}
            selected={null}
            reserveLabel="Tirar do capítulo"
            notice={free && <StaleTime made={time} compared={time} planned={planning.defaults} oneShot={planning.format === "one_shot"} busy={busy} onRecalculate={() => void command({ type: "pacing", pace: config.pace, sessions: planning.defaults.sessions, minutes: planning.defaults.minutes })} onUpdate={onPrepare} />}
            onOpen={open}
            onTime={(next) => command({ type: "pacing", pace: config.pace, ...next })}
            onDefer={(id) => command({ type: "edit", id, changes: { required: false } })}
            onReserve={(id) => command({ type: "reject", ids: [id] })}
        />
    )
}

export function SessionDialog({ session, pending, onSave, onClose }: { session: Pick<BoardSession, "id" | "title" | "summary">; pending: boolean; onSave: (title: string, summary: string) => Promise<boolean>; onClose: () => void }) {
    const [title, setTitle] = useState(session.title)
    const [summary, setSummary] = useState(session.summary)
    const [error, setError] = useState(false)
    const save = async () => {
        if (!title.trim()) return setError(true)
        if (await onSave(title.trim(), summary.trim())) onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && !pending && onClose()} title="Editar sessão" description="O nome e o resumo que você vê no plano." confirmLabel="Salvar" pending={pending} onConfirm={() => void save()}>
            <div className="space-y-3">
                <Field id={`session-title-${session.id}`} label="Título">
                    <Input
                        id={`session-title-${session.id}`}
                        value={title}
                        maxLength={PLAN_LIMITS.title}
                        aria-invalid={error}
                        onChange={(event) => {
                            setError(false)
                            setTitle(event.target.value)
                        }}
                    />
                </Field>
                {error && (
                    <p role="alert" className="text-xs text-red-300">
                        Dê um nome à sessão.
                    </p>
                )}
                <Field id={`session-summary-${session.id}`} label="Resumo">
                    <Textarea id={`session-summary-${session.id}`} rows={5} maxLength={PLAN_LIMITS.text} value={summary} onChange={(event) => setSummary(event.target.value)} />
                </Field>
            </div>
        </ConfirmDialog>
    )
}

export function ImpactsTab() {
    const { dto, showItem } = useChapter()
    if (!dto.impacts.length) return <EmptyState card size="sm" icon={Waypoints} title="Nenhum outro capítulo é afetado." />
    return (
        <div className="space-y-3">
            <p className="text-sm text-white/65">Aplicar muda só este capítulo. Estes outros têm ligação com ele:</p>
            <ul className="space-y-2" aria-label="Capítulos com ligação">
                {dto.impacts.map((impact) => (
                    <li key={impact.chapterId} className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                            <h4 className="min-w-0 break-words font-semibold text-white">{impact.title}</h4>
                            <span className={cn("mr-auto rounded-full border px-2 py-0.5 text-[11px]", impact.prepared ? "border-amber-400/40 bg-amber-500/10 text-amber-100" : "border-white/20 text-white/65")}>{impact.prepared ? "Pode precisar de revisão" : "Vai usar isto quando for preparado"}</span>
                            <Button size="sm" variant="ghost" aria-label={`Ver “${impact.title}” na linha do tempo`} onClick={() => showItem(impact.chapterId)}>
                                Ver <ArrowRight aria-hidden />
                            </Button>
                        </div>
                        <ul className="list-disc space-y-1 pl-5 text-white/75">
                            {impact.reasons.map((reason) => (
                                <li key={reason}>{reason}</li>
                            ))}
                        </ul>
                        {impact.entries.length > 0 && (
                            <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                                Usam os dois:{" "}
                                {impact.entries.map((id) => (
                                    <ProposalMention key={id} id={id} />
                                ))}
                            </p>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    )
}
