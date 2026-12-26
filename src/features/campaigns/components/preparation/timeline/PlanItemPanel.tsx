"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRight, CircleCheck, ImageIcon, MapPin, Plus, Save, TriangleAlert, Undo2, X } from "lucide-react"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/lib/utils"
import { useMarkHappened } from "../../../hooks/useCampaignPlan"
import { useCampaignResource } from "../../../hooks/useCampaignTable"
import type { JournalMentionDto } from "../../../journal/types"
import { childKindsOf, PLAN_KIND_LABELS, PLAN_LIMITS, PLAN_STATUS_LABELS, PLAN_STATUSES, type PlanStatus } from "../../../plan/constants"
import { EMPTY_MILESTONE } from "../../../plan/commands"
import type { PlanChanges } from "../../../plan/schema"
import { planRoutes } from "../../../plan/tree"
import type { PlanFactDto, PlanNode } from "../../../plan/types"
import type { Library } from "../../../scenes/schema"
import { AttachmentPicker } from "../../journal/AttachmentPicker"
import { JournalMentionsProvider } from "../../journal/entity/entity-context"
import { CampaignJournalTargetLink } from "../../journal/journal-navigation"
import { ChapterBrief, OpenScript, SessionPlan } from "../chapters/ChapterBrief"
import { ChapterBadge } from "../chapters/ChapterRuns"
import { usePreparationNavigation } from "../preparation-navigation"
import { EntryField, MilestoneField, RequirementsField } from "./plan-fields"
import { ItemDivergences } from "./compare/DivergenceList"
import { useComparison } from "./compare/useTimelineComparison"
import { RouteMark, RoutesSection } from "./RouteMarks"
import { useTimeline, useTimelineActions, type TimelineDraft } from "./timeline-context"
import { NowBadge, PLAN_ICONS, Section, StageBadge } from "./timeline-ui"

export interface PlanItemPanelProps {
    node: PlanNode
    draft: TimelineDraft | undefined
    saving: boolean
    error: string | null
    /** Para onde vai o foco ao abrir; nulo deixa onde está. */
    focus: "heading" | "title" | null
    onChange: (changes: PlanChanges, picked?: JournalMentionDto) => void
    onSave: () => void
    onDiscard: () => void
    onClose: () => void
    className?: string
}

/** Detalhes de um item. Os campos esperam o Salvar; momento atual, "Aconteceu", caminhos e lugares valem na hora. */
export function PlanItemPanel({ node, draft, saving, error, focus, onChange, onSave, onDiscard, onClose, className }: PlanItemPanelProps) {
    const { tree, stages, issues, content, entries, facts } = useTimeline()
    const { editable, open, add, menu, ask, run, originalVersion } = useTimelineActions()
    const heading = useRef<HTMLHeadingElement>(null)
    const title = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (focus === "heading") heading.current?.focus({ preventScroll: true })
        if (focus === "title") {
            title.current?.focus({ preventScroll: true })
            title.current?.select()
        }
        // Em tela estreita o painel toma o lugar da lista, que podia estar rolada até longe.
        if (focus) heading.current?.scrollIntoView({ block: "nearest" })
        // Só ao abrir o item.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const value = { ...node, ...draft?.changes }
    const known = useMemo(() => new Map([...entries, ...(draft?.picked ?? []).map((entry) => [entry.id, entry] as const)]), [entries, draft?.picked])
    const mentions = useMemo(() => [...known.values()], [known])
    const Icon = PLAN_ICONS[node.kind]
    const current = content.currentNodeId === node.id
    const fact = node.entryId ? facts.get(node.entryId) : undefined
    const frame = useComparison()?.playback.frame
    const id = (field: string) => `plan-${field}-${node.id}`
    const children = tree.childrenOf(node.id)
    const script = node.kind === "session" ? node.id : node.kind === "scene" && node.parentId && tree.byId.get(node.parentId)?.kind === "session" ? node.parentId : null
    return (
        <section
            aria-labelledby={id("heading")}
            data-testid="plan-item-panel"
            className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-sm text-white", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.stopPropagation()
                onClose()
            }}
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1 space-y-1">
                    <nav aria-label="Onde o item está" className="flex flex-wrap items-center gap-1 text-xs text-white/50">
                        {tree
                            .ancestorsOf(node.id)
                            .reverse()
                            .map((parent) => (
                                <span key={parent.id} className="inline-flex min-w-0 items-center gap-1">
                                    <button type="button" className="max-w-40 truncate underline-offset-2 hover:text-white hover:underline" onClick={() => open(parent.id)}>
                                        {parent.title}
                                    </button>
                                    ›
                                </span>
                            ))}
                        {PLAN_KIND_LABELS[node.kind]}
                    </nav>
                    <h3 ref={heading} id={id("heading")} tabIndex={-1} className="flex scroll-mt-28 items-start gap-2 text-base font-semibold outline-none">
                        <Icon className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
                        <span className="min-w-0 break-words">{node.title}</span>
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {(frame ? frame.nowId === node.id : current) && <NowBadge />}
                        <StageBadge stage={stages.get(node.id)!} />
                        <RouteMark id={node.id} />
                        <ChapterBadge node={node} />
                    </div>
                </div>
                <Button
                    size="sm"
                    variant="ghost"
                    aria-haspopup="menu"
                    onClick={(event) => {
                        const box = event.currentTarget.getBoundingClientRect()
                        menu?.(node.id, { x: box.left, y: box.bottom })
                    }}
                >
                    Ações
                </Button>
                <Button size="icon" variant="ghost" aria-label="Fechar detalhes" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            <JournalMentionsProvider mentions={mentions}>
                <form
                    className="flex min-h-0 flex-1 flex-col"
                    onSubmit={(event) => {
                        event.preventDefault()
                        onSave()
                    }}
                >
                    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
                        {draft?.conflict && (
                            <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                                O plano mudou enquanto você escrevia. Seu texto continua aqui: confira e salve de novo.
                            </p>
                        )}
                        {issues.get(node.id)?.map((issue) => (
                            <p key={issue.text} className="flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {issue.text}
                            </p>
                        ))}
                        <ItemDivergences id={node.id} />
                        <Field id={id("title")} label="Título">
                            <Input ref={title} id={id("title")} value={value.title} maxLength={PLAN_LIMITS.title} readOnly={!editable} onChange={(event) => onChange({ title: event.target.value })} />
                        </Field>
                        <Field id={id("summary")} label={node.kind === "milestone" ? "O que está em jogo" : "Resumo"}>
                            <Textarea id={id("summary")} value={value.summary} rows={4} maxLength={PLAN_LIMITS.text} readOnly={!editable} onChange={(event) => onChange({ summary: event.target.value })} />
                        </Field>
                        {node.kind === "chapter" && <LevelsField id={id("levels")} value={value.levels} editable={editable} onChange={(levels) => onChange({ levels })} />}
                        {node.kind === "chapter" && <ChapterBrief node={node} brief={value.brief} known={known} onChange={(brief, picked) => onChange({ brief }, picked)} />}
                        {node.kind === "session" && <SessionPlan node={node} />}
                        {script && (
                            <Section title="Roteiro" hint={node.kind === "session" ? "Cenas, NPCs, pistas, encontros e finais para conduzir a sessão." : "O que acontece nesta cena está no roteiro da sessão."}>
                                <OpenScript sessionId={script} />
                            </Section>
                        )}
                        {script && <RoutesSection />}
                        <Section title="Intenção">
                            <GlassSelector size="sm" value={value.status} disabled={!editable} layoutId={id("status")} options={PLAN_STATUSES.map((status) => ({ value: status, label: PLAN_STATUS_LABELS[status] }))} onChange={(status) => onChange({ status: status as PlanStatus })} />
                        </Section>
                        <Section title="Na história" hint={editable && originalVersion === null ? "Ao marcar o primeiro “Agora” ou “Aconteceu”, o plano de hoje fica guardado como plano original." : undefined}>
                            <Lived node={node} fact={fact} />
                            {editable && (
                                <Button type="button" size="sm" variant="outline" onClick={() => void run([{ type: "set-current", id: current ? null : node.id }])}>
                                    <MapPin aria-hidden /> {current ? "Tirar o momento atual" : "Marcar como momento atual"}
                                </Button>
                            )}
                        </Section>
                        <Section title="Envolvidos">
                            <EntryField ids={value.involved} known={known} label="Registros envolvidos" onChange={(involved, picked) => onChange({ involved }, picked)} />
                        </Section>
                        <Arcs value={value.arcIds} onChange={(arcIds) => onChange({ arcIds })} />
                        {node.kind === "scene" && <ScenePart value={value} onChange={onChange} />}
                        {node.kind === "milestone" && <MilestoneField id={node.id} value={value.milestone ?? EMPTY_MILESTONE} known={known} onChange={(milestone) => onChange({ milestone })} onPicked={(entry) => onChange({}, entry)} />}
                        <Section title="Depende de">
                            <RequirementsField id={node.id} value={value.requires} onChange={(requires) => onChange({ requires })} />
                        </Section>
                        <Routes node={node} />
                        {childKindsOf(node.kind).length > 0 && (
                            <Section title="Dentro deste item">
                                {children.length > 0 && (
                                    <ul className="space-y-1">
                                        {children.map((child) => {
                                            const ChildIcon = PLAN_ICONS[child.kind]
                                            return (
                                                <li key={child.id}>
                                                    <button type="button" onClick={() => open(child.id)} className="flex w-full items-center gap-2 rounded-lg border border-white/10 px-2 py-1.5 text-left hover:border-primary/50">
                                                        <ChildIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                                                        <span className="min-w-0 truncate">{child.title}</span>
                                                    </button>
                                                </li>
                                            )
                                        })}
                                    </ul>
                                )}
                                {editable && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {childKindsOf(node.kind).map((kind) => (
                                            <Button key={kind} type="button" size="sm" variant="outline" onClick={() => add(kind, node.id)}>
                                                <Plus aria-hidden /> {PLAN_KIND_LABELS[kind]}
                                            </Button>
                                        ))}
                                    </div>
                                )}
                            </Section>
                        )}
                        {editable && (
                            <Button type="button" size="sm" variant="ghost" className="text-red-300 hover:text-red-200" onClick={() => ask({ type: "remove", id: node.id })}>
                                Excluir {PLAN_KIND_LABELS[node.kind].toLowerCase()}…
                            </Button>
                        )}
                    </div>
                    {editable && draft && (
                        <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 p-3">
                            <p role={error ? "alert" : "status"} className={cn("mr-auto text-xs", error ? "text-red-300" : "text-amber-200")}>
                                {error ?? "Alterações não salvas"}
                            </p>
                            <Button type="button" size="sm" variant="ghost" onClick={onDiscard} disabled={saving}>
                                <Undo2 aria-hidden /> Descartar
                            </Button>
                            <Button type="submit" size="sm" disabled={saving}>
                                <Save aria-hidden /> {saving ? "Salvando…" : "Salvar"}
                            </Button>
                        </footer>
                    )}
                </form>
            </JournalMentionsProvider>
        </section>
    )
}

const FACT_KEYS: (keyof PlanFactDto)[] = ["title", "label", "excerpt"]

function Lived({ node, fact }: { node: PlanNode; fact: PlanFactDto | undefined }) {
    const { loose } = useTimeline()
    const { campaign, editable, run } = useTimelineActions()
    const mark = useMarkHappened(campaign.id)
    const view = useComparison()
    // A revisão e a correção do mestre podem dizer outra coisa do que a ligação com o diário, que só ele muda.
    const lived = view?.comparison.lived.has(node.id) ?? false
    const told = view?.playback.frame?.lived.has(node.id) ?? lived
    if (lived && !told) return <p className="text-xs text-white/70">Nesta altura da reprodução, ainda não aconteceu.</p>
    const happened = told && <p className="text-xs text-white/70">Já aconteceu, segundo a revisão da sessão ou a sua correção.</p>
    const matched = view?.data.matches.some((row) => row.unitId === node.id && row.way === "is" && row.by === "master")
    if (node.entryId)
        return (
            <div className="space-y-1 rounded-lg border border-emerald-300/30 bg-emerald-500/10 p-2" data-testid="plan-item-fact">
                {(!fact || matched) && happened}
                {fact ? (
                    <>
                        <CampaignJournalTargetLink campaignId={campaign.id} target={{ entryId: fact.entryId, kind: fact.kind }} className="font-medium underline-offset-2 hover:underline">
                            {fact.title}
                        </CampaignJournalTargetLink>
                        {fact.label && <p className="text-xs text-white/60">{fact.label}</p>}
                        {fact.excerpt && <p className="line-clamp-4 text-xs text-white/70">{fact.excerpt}</p>}
                        {view?.data.states[node.id] && !lived && <p className="text-xs text-amber-200">Você corrigiu na comparação: este acontecimento foi outro item. A ligação com o diário continua aqui.</p>}
                    </>
                ) : (
                    <>
                        <p className="text-xs text-white/70">{told ? "A entrada ligada a ele no diário é outra e não está marcada como acontecida." : "A entrada ligada não está marcada como acontecida, então este item ainda não conta."}</p>
                        {editable && (
                            <Button type="button" size="sm" variant="outline" disabled={mark.isPending} onClick={() => mark.mutate(node.entryId!)}>
                                <CircleCheck aria-hidden /> {told ? "Marcar a entrada como acontecida" : "Marcar como aconteceu"}
                            </Button>
                        )}
                    </>
                )}
                {editable && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => void run([{ type: "update", id: node.id, changes: { entryId: null } }])}>
                        Desligar do diário
                    </Button>
                )}
            </div>
        )
    if (!editable) return happened || <p className="text-xs text-white/50">Ainda não aconteceu.</p>
    if (!loose.length) return happened || <p className="text-xs text-white/50">Quando o capítulo ou acontecimento estiver no diário como “Já aconteceu na história”, ligue-o aqui.</p>
    return (
        <div className="space-y-2">
            {happened}
            <SearchPicker
                modal
                items={loose}
                getKey={(item) => item.entryId}
                searchKeys={FACT_KEYS}
                selectedKey={null}
                onPick={(item) => void run([{ type: "update", id: node.id, changes: { entryId: item.entryId } }])}
                searchLabel="Buscar no que já aconteceu"
                listLabel="O que já aconteceu"
                emptyText="Nada marcado como acontecido fora do plano"
                emptySearchText="Nada encontrado"
                contentClassName="z-[10001] w-[max(var(--radix-popover-trigger-width),16rem)] max-w-[calc(100vw-1rem)]"
                renderItem={(item) => (
                    <span className="min-w-0">
                        <span className="block break-words">{item.title}</span>
                        {item.label && <span className="block text-xs text-white/50">{item.label}</span>}
                    </span>
                )}
                trigger={
                    <Button type="button" size="sm" variant="outline">
                        <CircleCheck aria-hidden /> Aconteceu…
                    </Button>
                }
            />
        </div>
    )
}

/** Vazio nos dois campos é "sem nível definido"; com um só preenchido, vale o mesmo nível nos dois. */
export function LevelsField({ id, value, editable, onChange }: { id: string; value: PlanNode["levels"]; editable: boolean; onChange: (levels: PlanNode["levels"]) => void }) {
    if (!editable && !value) return null
    const change = (key: "from" | "to", text: string) => {
        const level = Math.min(PLAN_LIMITS.level, Math.max(1, Math.trunc(Number(text))))
        if (!text.trim() || !Number.isFinite(level)) return onChange(null)
        const next = { from: value?.from ?? level, to: value?.to ?? level, [key]: level }
        onChange(next.from <= next.to ? next : { from: level, to: level })
    }
    return (
        <Section title="Níveis dos personagens">
            <div className="flex items-center gap-2 text-xs text-white/60">
                {(["from", "to"] as const).map((key) => (
                    <label key={key} className="flex items-center gap-2">
                        {key === "from" ? "Do" : "ao"}
                        <Input id={`${id}-${key}`} type="number" inputMode="numeric" min={1} max={PLAN_LIMITS.level} aria-label={key === "from" ? "Nível inicial" : "Nível final"} className="w-20" value={value?.[key] ?? ""} readOnly={!editable} onChange={(event) => change(key, event.target.value)} />
                    </label>
                ))}
            </div>
        </Section>
    )
}

function Arcs({ value, onChange }: { value: readonly string[]; onChange: (ids: string[]) => void }) {
    const { content } = useTimeline()
    const { editable, ask } = useTimelineActions()
    if (!editable && !value.length) return null
    return (
        <Section title="Arcos">
            <div className="flex flex-wrap gap-1.5">
                {content.arcs.map((arc) => {
                    const active = value.includes(arc.id)
                    return (
                        <button key={arc.id} type="button" aria-pressed={active} disabled={!editable} onClick={() => onChange(active ? value.filter((id) => id !== arc.id) : [...value, arc.id])} className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs pointer-coarse:py-2", active ? "border-white/60 bg-white/15 text-white" : "border-white/10 text-white/60 hover:text-white")}>
                            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: arc.color }} />
                            <span className="truncate">{arc.title}</span>
                        </button>
                    )
                })}
                {editable && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => ask({ type: "arcs" })}>
                        {content.arcs.length ? "Gerenciar arcos" : "Criar arco"}
                    </Button>
                )}
            </div>
        </Section>
    )
}

const NONE = "nenhuma"

function ScenePart({ value, onChange }: { value: Pick<PlanNode, "sceneId" | "imageId">; onChange: (changes: PlanChanges) => void }) {
    const { scenes: known } = useTimeline()
    const { campaign, editable } = useTimelineActions()
    const navigation = usePreparationNavigation()
    const library = useCampaignResource<Library>(campaign, "scenes", { active: editable })
    const [picking, setPicking] = useState(false)
    const scenes = library.data?.items ?? []
    const { sceneId, imageId } = value
    const listed = !sceneId || scenes.some((scene) => scene.id === sceneId)
    return (
        <>
            <Section title="Cena da mesa" hint="A cena preparada com mapa e tokens, se já existir.">
                <Select value={sceneId ?? NONE} disabled={!editable} onValueChange={(next) => onChange({ sceneId: next === NONE ? null : next })}>
                    <SelectTrigger aria-label="Cena da mesa">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={NONE}>Nenhuma cena</SelectItem>
                        {!listed && <SelectItem value={sceneId}>{known.get(sceneId)?.name ?? "Cena removida"}</SelectItem>}
                        {scenes.map((scene) => (
                            <SelectItem key={scene.id} value={scene.id}>
                                {scene.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {sceneId && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => navigation?.go({ area: "cenas" })}>
                        Ver nas cenas <ArrowRight aria-hidden />
                    </Button>
                )}
            </Section>
            {(editable || imageId) && (
                <Section title="Imagem">
                    {picking || !editable ? null : (
                        <Button type="button" size="sm" variant="outline" onClick={() => setPicking(true)}>
                            <ImageIcon aria-hidden /> {imageId ? "Trocar imagem" : "Escolher na biblioteca"}
                        </Button>
                    )}
                    {picking ? (
                        <AttachmentPicker campaignId={campaign.id} value={imageId ? [imageId] : []} onChange={(ids) => onChange({ imageId: ids.find((id) => id !== imageId) ?? null })} />
                    ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- imagem privada da campanha.
                        imageId && <img src={`/api/campaigns/${campaign.id}/media/${imageId}/thumbnail`} alt="Imagem da cena" className="max-h-40 rounded-lg object-cover" />
                    )}
                </Section>
            )}
        </>
    )
}

function Routes({ node }: { node: PlanNode }) {
    const { tree, content } = useTimeline()
    const { editable, open, branch, ask, run } = useTimelineActions()
    const routes = planRoutes(content)
    const outgoing = routes.filter((route) => route.from === node.id)
    const incoming = routes.filter((route) => route.to === node.id)
    const link = (id: string) => (
        <button type="button" onClick={() => open(id)} className="min-w-0 truncate text-left underline-offset-2 hover:underline">
            {tree.byId.get(id)?.title}
        </button>
    )
    if (!editable && !outgoing.length && !incoming.length) return null
    return (
        <Section title="Caminhos" hint={outgoing.length || incoming.length ? undefined : "Sem caminho desenhado, vale a ordem dos itens."}>
            {incoming.length > 0 && (
                <ul className="space-y-1 text-xs text-white/70" aria-label="Vem de">
                    {incoming.map((route) => (
                        <li key={route.id} className="flex min-w-0 items-center gap-1">
                            Vem de {link(route.from)}
                        </li>
                    ))}
                </ul>
            )}
            {outgoing.length > 0 && (
                <ul className="space-y-1.5" aria-label="Leva a">
                    {outgoing.map((route) => (
                        <li key={route.id} className="space-y-1 rounded-lg border border-white/10 p-2 text-xs">
                            <div className="flex min-w-0 items-center gap-1">
                                <ArrowRight className="size-3.5 shrink-0 text-primary" aria-hidden /> {link(route.to)}
                                {editable && !route.choice && (
                                    <button type="button" aria-label={`Apagar o caminho para ${tree.byId.get(route.to)?.title}`} onClick={() => void run([{ type: "disconnect", id: route.id }])} className="ml-auto grid size-6 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-9">
                                        <X className="size-3.5" aria-hidden />
                                    </button>
                                )}
                            </div>
                            {route.choice ? <p className="text-white/50">Alternativa do marco: {route.label}</p> : editable ? <PathLabel key={route.label} path={route} /> : route.label && <p className="text-white/60">{route.label}</p>}
                        </li>
                    ))}
                </ul>
            )}
            {editable && (
                <div className="flex flex-wrap gap-1.5">
                    <Button type="button" size="sm" variant="outline" onClick={() => branch(node.id)}>
                        Abrir outra rota
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => ask({ type: "connect", id: node.id })}>
                        Reunir em…
                    </Button>
                </div>
            )}
        </Section>
    )
}

/** O rótulo é salvo ao sair do campo. */
function PathLabel({ path }: { path: { id: string; from: string; to: string; label: string } }) {
    const { run } = useTimelineActions()
    const [label, setLabel] = useState(path.label)
    const save = () => {
        const { id, from, to } = path
        if (label.trim() !== path.label) void run([{ type: "connect", path: { id, from, to, label: label.trim() } }])
    }
    return (
        <Input
            value={label}
            maxLength={PLAN_LIMITS.label}
            aria-label="Quando o grupo segue este caminho"
            placeholder="Quando o grupo segue por aqui…"
            className="h-8 text-xs"
            onChange={(event) => setLabel(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                save()
            }}
        />
    )
}
