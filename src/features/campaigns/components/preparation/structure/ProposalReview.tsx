"use client"

import { useMemo, useState } from "react"
import { ArrowLeftRight, Check, SearchX, TriangleAlert, Users } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { SearchInput } from "@/components/ui/search-input"
import { cn } from "@/lib/utils"
import { KIND_ICONS } from "../../../journal/entity-visuals"
import { nameKey } from "../../../journal/aliases"
import { budgetOf } from "../../../format/budget"
import { ENDING_OUTCOME_LABELS } from "../../../plan/constants"
import { isEssentialBeat, SHEET_KINDS, STRUCTURE_KIND_LABELS, STRUCTURE_KINDS, type CutKind, type SheetKind } from "../../../structure/constants"
import type { ContradictionDto, StructureItemDto } from "../../../structure/dto"
import { lackingIn, milestonesIn, neededBy, timeIn } from "../../../structure/timing"
import type { Segment } from "../../../structure/types"
import { asItem, pendingDecisions, plainText, proposalPlan, sectionOf, sourceCount, titleOf } from "../../../structure/view"
import type { Campaign } from "../../../types"
import type { StructureSection, TimelineViewMode } from "../../../world/links"
import { BudgetPanel, NoTime, StaleTime, type BudgetRow } from "../budget/BudgetPanel"
import { CutsSection, type CutRow } from "../budget/CutsSection"
import { plural } from "../materials/materials-ui"
import { TimelineActionsProvider, TimelineModelProvider, useTimelineModel, type TimelineActions, type TimelineSource } from "../timeline/timeline-context"
import { TimelineCanvas } from "../timeline/TimelineCanvas"
import { TimelineList } from "../timeline/TimelineList"
import { DoubtsSection, MissingSection } from "./CoverageSection"
import { OpenTitle } from "./OpenTitle"
import { StatusBadge, TargetField } from "./ProposalPanel"
import { OriginSummary, Segments, SegmentView } from "./ProposalText"
import { ShowMore, useShown } from "./ShowMore"
import { CAST_GRID } from "./StructureSkeletons"
import { useStructure } from "./structure-context"

const byOrder = (a: StructureItemDto, b: StructureItemDto) => STRUCTURE_KINDS.indexOf(a.kind) - STRUCTURE_KINDS.indexOf(b.kind) || a.content.order - b.content.order
/** Aprova de uma vez o que está à vista. */
export function ApproveSection({ section, label }: { section: StructureSection; label: string }) {
    const { dto, editable, running, actions, approve } = useStructure()
    const ids = dto.items.filter((item) => sectionOf(item.kind) === section && item.status === "pending").map((item) => item.id)
    if (!editable || !ids.length) return null
    return (
        <Button size="sm" variant="outline" disabled={actions.busy || running} onClick={() => approve(ids)}>
            <Check aria-hidden /> {label} ({ids.length})
        </Button>
    )
}

export function StoryTab({ selected }: { selected: string | null }) {
    const { dto } = useStructure()
    const items = dto.items.filter((item) => sectionOf(item.kind) === "historia").sort(byOrder)
    return (
        <div className="space-y-3">
            <div className="flex justify-end">
                <ApproveSection section="historia" label="Aprovar a história" />
            </div>
            {items.map((item) => (
                <article key={item.id} aria-label={titleOf(item)} className={cn("space-y-2 rounded-2xl border bg-white/[0.03] p-4", selected === item.id ? "border-primary/60" : "border-white/10", item.status === "rejected" && "opacity-55")}>
                    <header className="flex flex-wrap items-center gap-2">
                        {item.kind === "ending" && <span className="text-xs text-white/50">{[STRUCTURE_KIND_LABELS.ending, item.content.outcome && ENDING_OUTCOME_LABELS[item.content.outcome]].filter(Boolean).join(" · ")}</span>}
                        <h4 className="mr-auto min-w-0 break-words">
                            <OpenTitle item={item} />
                        </h4>
                        <StatusBadge item={item} />
                    </header>
                    <Segments segments={item.content.segments} />
                </article>
            ))}
        </div>
    )
}

const MODES = [
    { value: "mapa" as const, label: "Mapa" },
    { value: "lista" as const, label: "Lista" },
]
const nothing = () => {}
const never = async () => "failed" as const

/** Quanto a one-shot leva contra o que o grupo tem, e o que a fonte tem a mais (DND-169). */
function AdventureBudget({ selected, onUpdate }: { selected: string | null; onUpdate: () => void }) {
    const { dto, run, editable, running, actions, open } = useStructure()
    // Aberto aqui, e não na lista: abrir o material e voltar cai no mesmo lugar.
    const [cuts, setCuts] = useState<CutKind | null>(null)
    const items = useMemo(() => dto.items.map(asItem), [dto.items])
    const free = editable && !running
    if (!run.oneShot || !run.time) return dto.planning.format === "one_shot" ? <NoTime busy={!free || actions.busy} onUpdate={onUpdate} /> : null
    const { time } = run
    const { total, slack } = budgetOf(time)
    const rows = milestonesIn(items).map(({ item, content }): BudgetRow => {
        const { minutes, required, beat } = timeIn(content)
        return { id: item.id, title: content.title, minutes, required, beat, sources: sourceCount(content.segments), movable: item.status === "pending" && !isEssentialBeat(beat) && neededBy(items, item.id) === null }
    })
    const reserved = dto.items.flatMap((item): CutRow[] => (item.reserved ? [{ id: item.id, kind: "reserved", title: titleOf(item), reason: "Você tirou da aventura.", minutes: timeIn(item.content).minutes, segments: item.content.segments, restorable: true }] : []))
    return (
        <BudgetPanel
            title="Duração da aventura"
            rows={rows}
            time={time}
            total={total}
            slack={slack === null || time.sessions === null ? null : slack * time.sessions}
            lacking={lackingIn(items)}
            source={run.config.freedom === "faithful"}
            editable={free}
            busy={actions.busy}
            selected={selected}
            notice={free && <StaleTime made={run.oneShot} compared={time} planned={dto.planning.defaults} oneShot={dto.planning.format === "one_shot"} busy={actions.busy} onRecalculate={() => void actions.command({ type: "retime", sessions: dto.planning.defaults.sessions, minutes: dto.planning.defaults.minutes })} onUpdate={onUpdate} />}
            onOpen={open}
            onTime={(next) => actions.command({ type: "retime", ...next })}
            onDefer={(id) => actions.command({ type: "estimate", id, minutes: rows.find((row) => row.id === id)!.minutes, required: false })}
            onReserve={(id) => actions.command({ type: "reserve", id })}
        >
            <CutsSection cuts={[...run.cuts.map((cut) => ({ ...cut, restorable: cut.kind === "reserved" })), ...reserved]} timed={time.minutes !== null} editable={free} busy={actions.busy} open={cuts} onOpen={setCuts} onRestore={(id) => void actions.command({ type: "restore", id })} />
        </BudgetPanel>
    )
}

/** O roteiro proposto no mesmo mapa da linha do tempo, só para ler: as ações ficam no painel do item. */
export function RouteTab({ campaign, mode, onMode, selected, onUpdate }: { onUpdate: () => void; campaign: Campaign; mode: TimelineViewMode; onMode: (mode: TimelineViewMode) => void; selected: string | null }) {
    const { dto, mentions, open, drafts } = useStructure()
    const source = useMemo<TimelineSource>(() => ({ ...proposalPlan(dto), facts: [], entries: [...mentions], scenes: [], images: [] }), [dto, mentions])
    const model = useTimelineModel(source, null)
    const actions = useMemo<TimelineActions>(() => ({ campaign, editable: false, revision: 0, originalVersion: null, run: never, open, add: nothing, branch: nothing, menu: null, ask: nothing, unsaved: new Set(drafts.keys()) }), [campaign, open, drafts])
    const arcs = dto.items.filter((item) => item.kind === "arc").sort(byOrder)
    const rejected = dto.items.filter((item) => sectionOf(item.kind) === "linha" && item.kind !== "arc" && item.status === "rejected" && !item.reserved)
    const node = model.tree.byId.has(selected ?? "") ? selected : null
    return (
        <div className="space-y-3">
            <AdventureBudget selected={selected} onUpdate={onUpdate} />
            <div className="flex flex-wrap items-center gap-2">
                <GlassSelector size="sm" value={mode} options={MODES} onChange={(next) => onMode(next as TimelineViewMode)} layoutId="structure-view-mode" />
                <span className="mr-auto" />
                <ApproveSection section="linha" label="Aprovar o roteiro" />
            </div>
            {arcs.length > 0 && (
                <ul aria-label="Arcos" className="flex flex-wrap gap-1.5">
                    {arcs.map((item) => {
                        const color = model.content.arcs.find((arc) => arc.id === item.id)?.color
                        return (
                            <li key={item.id}>
                                <button type="button" data-proposal={item.id} aria-current={selected === item.id || undefined} onClick={() => open(item.id)} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:py-2", selected === item.id ? "border-white/60 bg-white/15 text-white" : "border-white/10 text-white/75 hover:text-white", item.status === "rejected" && "line-through opacity-60")}>
                                    <span aria-hidden className="size-2.5 rounded-full bg-white/30" style={color ? { background: color } : undefined} /> {item.content.title}
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
            <TimelineModelProvider value={model}>
                <TimelineActionsProvider value={actions}>
                    {!model.content.nodes.length ? (
                        <EmptyState card size="sm" title="Nenhum capítulo na proposta." />
                    ) : mode === "mapa" ? (
                        <TimelineCanvas selected={node} start={null} right={0} className="h-[min(68dvh,720px)] min-h-80" />
                    ) : (
                        <TimelineList selected={node} />
                    )}
                </TimelineActionsProvider>
            </TimelineModelProvider>
            {rejected.length > 0 && (
                <section aria-label="Rejeitados" className="space-y-1 text-sm text-white/60">
                    <h4 className="text-xs font-semibold text-white/70">Rejeitados</h4>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1">
                        {rejected.map((item) => (
                            <li key={item.id}>
                                <OpenTitle item={item} />
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    )
}

/** Um livro grande rende centenas de fichas: elas aparecem aos poucos. */
const CAST_PAGE = 60

export function CastTab({ selected }: { selected: string | null }) {
    const { dto } = useStructure()
    const [kind, setKind] = useState<SheetKind | "all">("all")
    const [term, setTerm] = useState("")
    const all = dto.items.filter((item) => sectionOf(item.kind) === "elenco").sort(byOrder)
    const key = nameKey(term)
    const found = all.filter((item) => (kind === "all" || item.kind === kind) && (!key || [item.content.title, ...item.content.aliases].some((name) => nameKey(name).includes(key))))
    const { shown, left, more, reset } = useShown(found, CAST_PAGE, found.findIndex((item) => item.id === selected))
    const options = [{ value: "all" as const, label: `Todos (${all.length})` }, ...SHEET_KINDS.flatMap((value) => (all.some((item) => item.kind === value) ? [{ value, label: `${STRUCTURE_KIND_LABELS[value]} (${all.filter((item) => item.kind === value).length})` }] : []))]
    if (!all.length) return <EmptyState card size="sm" icon={Users} title="Ninguém no elenco desta proposta." />
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <GlassSelector size="sm" value={kind} options={options} onChange={(next) => {
                    reset()
                    setKind(next as SheetKind | "all")
                }} layoutId="structure-cast-kind" />
                <div className="mr-auto w-full min-w-44 sm:w-60">
                    <SearchInput value={term} onChange={(next) => {
                        reset()
                        setTerm(next)
                    }} debounceMs={150} placeholder="Buscar pelo nome..." aria-label="Buscar no elenco" />
                </div>
                <ApproveSection section="elenco" label="Aprovar o elenco" />
            </div>
            {shown.length ? (
                <ul className={CAST_GRID} aria-label="Elenco">
                    {shown.map((item) => {
                        const Icon = KIND_ICONS[item.kind as SheetKind]
                        return (
                            <li key={item.id} className={cn("space-y-2 rounded-xl border bg-white/[0.03] p-3", selected === item.id ? "border-primary/60" : "border-white/10", item.status === "rejected" && "opacity-55")}>
                                <div className="flex items-start gap-2">
                                    <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                                    <h4 className="min-w-0 flex-1 break-words text-sm">
                                        <OpenTitle item={item} />
                                    </h4>
                                    <StatusBadge item={item} />
                                </div>
                                <p className="line-clamp-3 text-xs leading-relaxed text-white/65">{plainText(item.content.segments) || "Sem texto."}</p>
                                <OriginSummary segments={item.content.motivation ? [...item.content.segments, item.content.motivation] : item.content.segments} />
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
            <ShowMore left={left} onClick={more} />
        </div>
    )
}

/** Quantas coisas esperam o mestre na aba Decisões. */
export function useDecisions() {
    const { dto, run } = useStructure()
    return useMemo(() => {
        const decisions = pendingDecisions(dto.items)
        return { ...decisions, count: decisions.targets.length + decisions.updates.length + decisions.news.length + decisions.alerts.length + run.contradictions.length + run.missing.length + run.doubts.length }
    }, [dto.items, run.contradictions, run.missing, run.doubts])
}

function ItemList({ title, hint, items }: { title: string; hint: string; items: readonly StructureItemDto[] }) {
    if (!items.length) return null
    return (
        <section aria-label={title} className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <h4 className="font-semibold text-white">
                {title} <span className="font-normal text-white/50">({items.length})</span>
            </h4>
            <p className="text-xs text-white/60">{hint}</p>
            <ul className="space-y-1 text-sm">
                {items.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-baseline gap-x-2">
                        <OpenTitle item={item} /> <span className="text-xs text-white/50">{STRUCTURE_KIND_LABELS[item.kind]}</span>
                    </li>
                ))}
            </ul>
        </section>
    )
}

function Contradiction({ row }: { row: ContradictionDto }) {
    const { editable, running, actions } = useStructure()
    const side = (segment: Segment, wins: boolean) => (
        <div className={cn("min-w-0 space-y-2 rounded-lg border p-3 text-sm", wins ? "border-emerald-400/40 bg-emerald-500/5" : "border-white/10 opacity-80")}>
            <p className={cn("text-[11px] font-semibold", wins ? "text-emerald-200" : "text-white/50")}>{wins ? "Vale este" : "Descartado"}</p>
            <SegmentView segment={segment} />
        </div>
    )
    return (
        <article aria-label={row.topic} className="space-y-2 rounded-xl border border-white/10 p-3">
            <h5 className="font-medium text-white">{row.topic}</h5>
            {row.reason && <p className="text-xs text-white/60">{row.reason}</p>}
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-2">
                {side(row.kept, !row.swapped)}
                {side(row.dropped, row.swapped)}
            </div>
            {editable && (
                <Button size="sm" variant="outline" disabled={actions.busy || running} onClick={() => void actions.command({ type: "swap", id: row.id, swapped: !row.swapped })}>
                    <ArrowLeftRight aria-hidden /> {row.swapped ? "Voltar à escolha da IA" : "Trocar: vale o outro"}
                </Button>
            )}
        </article>
    )
}

export function DecisionsTab({ onUpdate }: { onUpdate: () => void }) {
    const { run, editable, running } = useStructure()
    const { targets, updates, news, alerts, count } = useDecisions()
    const swapped = run.contradictions.some((row) => row.swapped)
    return (
        <div className="space-y-4">
            {count === 0 && !run.gaps.length && !run.trimmed && <EmptyState card size="sm" icon={Check} title="Nada espera uma decisão sua." />}
            {targets.length > 0 && (
                <section aria-label="Nomes que já existem" className="space-y-3 rounded-2xl border border-amber-400/25 bg-white/[0.03] p-4">
                    <h4 className="font-semibold text-white">
                        Nomes que já existem <span className="font-normal text-white/50">({targets.length})</span>
                    </h4>
                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-3">
                        {targets.map((item) => (
                            <li key={item.id} className="space-y-3 rounded-xl border border-white/10 p-3 text-sm">
                                <OpenTitle item={item} /> <span className="text-xs text-white/50">{STRUCTURE_KIND_LABELS[item.kind]}</span>
                                <p className="line-clamp-3 text-xs text-white/65">{plainText(item.content.segments)}</p>
                                <TargetField item={item} />
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            <DoubtsSection />
            <MissingSection />
            {run.contradictions.length > 0 && (
                <section aria-label="Contradições" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <h4 className="font-semibold text-white">
                        Contradições encontradas <span className="font-normal text-white/50">({run.contradictions.length})</span>
                    </h4>
                    <p className="text-xs text-white/60">São as que a IA percebeu; pode haver outras.</p>
                    {run.contradictions.map((row) => (
                        <Contradiction key={row.id} row={row} />
                    ))}
                    {swapped && editable && (
                        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 p-3 text-sm text-white">
                            <span className="min-w-0 flex-1 basis-56">A troca só muda os textos quando você atualizar a proposta.</span>
                            <Button size="sm" disabled={running} onClick={onUpdate}>
                                Atualizar a proposta
                            </Button>
                        </div>
                    )}
                </section>
            )}
            <ItemList title="Atualizações sugeridas" hint="As fontes mudaram algo que você já aprovou." items={updates} />
            <ItemList title="Versões novas" hint="A IA reescreveu itens que você editou. O seu texto continua valendo." items={news} />
            <ItemList title="Para conferir" hint="Algo citado não existe, ou o item saiu das fontes." items={alerts} />
            {(run.gaps.length > 0 || run.trimmed > 0) && (
                <section aria-label="O que ficou de fora" className="space-y-1 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm text-amber-100">
                    <h4 className="flex items-center gap-2 font-semibold">
                        <TriangleAlert className="size-4 shrink-0" aria-hidden /> O que ficou de fora
                    </h4>
                    <ul className="list-disc pl-5">
                        {run.gaps.map((gap) => (
                            <li key={gap.materialId}>
                                {gap.title}: {plural(gap.parts, ["parte sem texto lido", "partes sem texto lido"])}.
                            </li>
                        ))}
                        {run.trimmed > 0 && <li>{plural(run.trimmed, ["informação dos materiais não coube", "informações dos materiais não couberam"])} na proposta.</li>}
                    </ul>
                    {run.trimmed > 0 && editable && (
                        <div className="flex flex-wrap items-center gap-3 pt-1">
                            <span className="min-w-0 flex-1 basis-56">Esta proposta é de antes de a IA conseguir usar tudo. Atualize para incluir o que faltou: o que já foi lido é aproveitado.</span>
                            <Button size="sm" variant="outline" disabled={running} onClick={onUpdate}>
                                Atualizar a proposta
                            </Button>
                        </div>
                    )}
                </section>
            )}
        </div>
    )
}
