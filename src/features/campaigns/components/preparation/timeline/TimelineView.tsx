"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, Eye, Route } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { ErrorState } from "@/components/ui/error-state"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { useCampaignPlan, useCampaignPlanVersion, useCampaignPlanVersionActions } from "../../../hooks/useCampaignPlan"
import { CHAPTER_LIMITS } from "../../../chapters/constants"
import type { ChapterDto } from "../../../chapters/dto"
import { canPrepare, chapterOf, grownIn, type PartDraft } from "../../../chapters/view"
import { useCampaignChapters, useChapterActions } from "../../../hooks/useCampaignChapters"
import { usePreparationUse, usePreparationView, useSceneShown } from "../../../hooks/usePreparationTelemetry"
import type { JournalMentionDto } from "../../../journal/types"
import { branchCommands } from "../../../plan/commands"
import type { PlanKind } from "../../../plan/constants"
import { planIssues } from "../../../plan/reachability"
import { planChangesSchema, type PlanChanges } from "../../../plan/schema"
import type { CampaignPlanDto } from "../../../plan/types"
import type { Campaign } from "../../../types"
import { useUnsavedGuard } from "../useUnsavedGuard"
import { PreparationState } from "../PreparationState"
import type { PreparationNavigation } from "../preparation-navigation"
import { PickBar } from "../chapters/ChapterPicking"
import { ChapterReview } from "../chapters/ChapterReview"
import { ChapterRuns } from "../chapters/ChapterRuns"
import { ChapterSetup } from "../chapters/ChapterSetup"
import { ArcsDialog } from "./ArcsDialog"
import { CompareBar, CompareSkeleton } from "./compare/CompareBar"
import { DivergenceList } from "./compare/DivergenceList"
import { DivergencePanel, GhostPanel } from "./compare/DivergencePanel"
import { ComparisonProvider, useTimelineComparison } from "./compare/useTimelineComparison"
import type { AdjustDraft } from "./reconcile/reconcile-context"
import { ReconcileReview } from "./reconcile/ReconcileReview"
import { LooseFacts } from "./LooseFacts"
import { ConnectDialog, FactDialog, MoveDialog, RemoveDialog, SplitChapterDialog } from "./PlanDialogs"
import { PlanItemMenu, type MenuState } from "./PlanItemMenu"
import { PlanItemPanel } from "./PlanItemPanel"
import { TimelineActionsProvider, TimelineChaptersProvider, TimelineModelProvider, useTimelineModel, type TimelineActions, type TimelineChapters, type TimelineDialog, type TimelineDraft, type TimelineSource } from "./timeline-context"
import { NEW_TITLES } from "./timeline-ui"
import { TimelineLine, type TimelineLineHandle } from "./line/TimelineLine"
import type { LineCamera } from "./line/useLineCamera"
import { TimelineRoutesProvider, useTimelineRoutes } from "./RouteMarks"
import { StoryDialog } from "./StoryDialog"
import { StoryPanel } from "./StoryPanel"
import { TimelineCanvas } from "./TimelineCanvas"
import { TimelineLegend } from "./TimelineLegend"
import { TimelineList } from "./TimelineList"
import { TimelineSkeleton } from "./TimelineSkeleton"
import { TimelineToolbar } from "./TimelineToolbar"
import { useWidth, WIDE } from "./useWidth"
import { RestoreDialog, VersionsDialog, versionDate, versionTitle } from "./VersionsDialog"

/** O painel (24rem) e a margem dele, sobre o mapa. */
const PANEL = 392

/** O bastante para o último item chegar ao lugar. */
const GROWTH_MS = 2000

const focusKey = (userId: string, campaignId: string) => `linha-do-tempo:${userId}:${campaignId}`
function lastFocus(key: string) {
    try {
        return window.localStorage.getItem(key)
    } catch {
        return null
    }
}

/** Linha do tempo da campanha (DND-126): o que aconteceu, o agora e o que o mestre prepara, em mapa, linha ou lista. */
export function TimelineView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const plan = useCampaignPlan(campaign.id, active)
    const { query } = plan
    usePreparationView("timeline", { active: active && !plan.plan, ready: false, elements: 0, error: query.error })
    return (
        <div className="pt-4">
            {plan.plan ? (
                <Timeline campaign={campaign} navigation={navigation} data={plan.plan} plan={plan} active={active} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível carregar a linha do tempo." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <TimelineSkeleton />
            )}
        </div>
    )
}

function Timeline({ campaign, navigation, data, plan, active }: { campaign: Campaign; navigation: PreparationNavigation; data: CampaignPlanDto; plan: ReturnType<typeof useCampaignPlan>; active: boolean }) {
    const { location, go } = navigation
    const { run, keep, saving, query } = plan
    const [viewing, setViewing] = useState<number | null>(null)
    /** Onde estava ao sair desta aba. Quem volta por um atalho para outro item ou capítulo quer vê-lo no plano de hoje, e não na versão antiga. */
    const [left, setLeft] = useState<{ item: string | null; prep: string | null } | null>(null)
    if (!active && !left) setLeft({ item: location.item, prep: location.prep })
    if (active && left) {
        setLeft(null)
        if (location.item !== left.item || location.prep !== left.prep) setViewing(null)
    }
    const version = useCampaignPlanVersion(campaign.id, viewing)
    const versions = useCampaignPlanVersionActions(campaign.id, data.revision, keep)
    const old = viewing === null ? undefined : version.data
    const source = useMemo<TimelineSource>(() => (old ? { ...old, issues: planIssues(old) } : data), [old, data])
    /** O plano como ele é: painéis e diálogos editam sobre ele, nunca sobre o que a comparação soma. */
    const plain = useTimelineModel(source, location.entity)
    const comparison = useTimelineComparison({ campaignId: campaign.id, plan: data, plain, navigation, active: active && viewing === null })
    const { model, view: comparing } = comparison
    const canEdit = data.canEdit && campaign.status === "active" && viewing === null
    const editable = canEdit && !comparison.readOnly

    const [width, ref] = useWidth()
    const wide = width >= WIDE
    const mode = location.view ?? (wide ? "mapa" : "lista")
    /** O que o painel lê: o plano que se edita, na situação que a comparação calculou, ou a versão que está na tela, só para ler. */
    const shown = useMemo(() => (comparison.readOnly ? model : model.stages === plain.stages ? plain : { ...plain, stages: model.stages }), [comparison.readOnly, model, plain])
    const node = location.item && !location.divergence ? shown.tree.byId.get(location.item) : undefined
    const { selected } = comparison

    const key = focusKey(campaign.me.userId, campaign.id)
    const [remembered] = useState(() => lastFocus(key))
    useEffect(() => {
        if (!node || viewing !== null) return
        try {
            window.localStorage.setItem(key, node.id)
        } catch {
            /* Sem armazenamento, a tela só não lembra o último item. */
        }
    }, [key, node, viewing])
    const start = remembered && plain.tree.byId.has(remembered) ? remembered : data.currentNodeId

    const [drafts, setDrafts] = useState<ReadonlyMap<string, TimelineDraft>>(new Map())
    const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())
    const [menu, setMenu] = useState<MenuState | null>(null)
    const [dialog, ask] = useState<TimelineDialog | null>(null)
    const [restoring, setRestoring] = useState(false)
    const [focus, setFocus] = useState<{ id: string; on: "heading" | "title" } | null>(null)
    const root = useRef<HTMLDivElement>(null)
    const line = useRef<TimelineLineHandle>(null)
    /** O trecho da Linha que estava na tela, por versão do plano: trocar de modo e voltar não perde o lugar. */
    const [cameras] = useState(() => new Map<string, LineCamera>())

    const open = useCallback(
        (id: string | null, take = true) => {
            setFocus(id && take ? { id, on: "heading" } : null)
            // O que não é do plano atual abre só para leitura.
            const own = id === null || plain.tree.byId.has(id)
            go(own ? { item: id, divergence: null } : { item: null, divergence: id })
        },
        [go, plain.tree],
    )
    const close = () => {
        const from = selected
        open(null)
        // Quem fechou pelo teclado volta para o item na lista, para a linha ou para o mapa.
        requestAnimationFrame(() => {
            if (line.current) return line.current.focus(from)
            const row = root.current?.querySelector<HTMLElement>(`[data-plan-row="${from}"]`)
            ;(row ?? root.current?.querySelector<HTMLElement>("[role=application]"))?.focus({ preventScroll: true })
            row?.scrollIntoView({ block: "nearest" })
        })
    }
    const unsaved = useMemo<ReadonlySet<string>>(() => new Set(drafts.keys()), [drafts])
    const actions = useMemo<TimelineActions>(() => {
        const rename = (id: string) => {
            setFocus({ id, on: "title" })
            go({ item: id, divergence: null })
        }
        return {
            campaign,
            editable,
            revision: data.revision,
            originalVersion: data.originalVersion,
            run,
            open,
            add: (kind: PlanKind, parentId, index = null) => {
                const id = randomId()
                void run([{ type: "add", id, kind, parentId, index, changes: { title: NEW_TITLES[kind] } }])
                rename(id)
            },
            branch: (from) => {
                const kind = data.nodes.find((item) => item.id === from)?.kind
                if (!kind) return
                const id = randomId()
                void run(branchCommands(data, from, { id, title: NEW_TITLES[kind] }, randomId))
                rename(id)
            },
            menu: (id, { x, y }) => setMenu({ id, x, y }),
            ask,
            openArc:
                viewing === null
                    ? (id) => {
                          ask(null)
                          go({ area: "arcos-e-tempo", arcs: "arcos", arc: id })
                      }
                    : undefined,
            unsaved,
        }
    }, [campaign, editable, data, run, open, go, unsaved, setMenu, ask, viewing])

    const draft = node && viewing === null && !comparison.readOnly ? drafts.get(node.id) : undefined
    const setDraft = (id: string, next: TimelineDraft | null) =>
        setDrafts((before) => {
            const map = new Map(before)
            if (next) map.set(id, next)
            else map.delete(id)
            return map
        })
    const fail = (id: string, text: string | null) =>
        setErrors((before) => {
            const map = new Map(before)
            if (text) map.set(id, text)
            else map.delete(id)
            return map
        })
    const change = (id: string, changes: PlanChanges, picked?: JournalMentionDto) => {
        fail(id, null)
        setDrafts((before) => {
            const now = before.get(id)
            return new Map(before).set(id, { seen: data.revision, conflict: false, ...now, changes: { ...now?.changes, ...changes }, picked: picked ? [...(now?.picked ?? []), picked] : (now?.picked ?? []) })
        })
    }
    const [sending, setSending] = useState<string | null>(null)
    const save = async (id: string) => {
        const now = drafts.get(id)
        if (!now || sending) return
        const parsed = planChangesSchema.safeParse(now.changes)
        if (!parsed.success) return fail(id, parsed.error.issues.some((issue) => issue.path[0] === "title") ? "Dê um título ao item." : "Preencha ou remova os textos vazios.")
        setSending(id)
        const result = await run([{ type: "update", id, changes: parsed.data }], now.seen ?? undefined)
        setSending(null)
        setDrafts((before) => {
            const kept = before.get(id)
            if (!kept || result === "failed") return before
            if (result === "conflict") return new Map(before).set(id, { ...kept, seen: null, conflict: true })
            // O que ele escreveu enquanto salvava continua por salvar.
            const rest = Object.fromEntries(Object.entries(kept.changes).filter(([field, value]) => value !== now.changes[field as keyof PlanChanges]))
            const map = new Map(before)
            if (Object.keys(rest).length) map.set(id, { ...kept, changes: rest, seen: now.seen ?? data.revision, conflict: false })
            else map.delete(id)
            return map
        })
    }

    // Um item que saiu do plano leva o rascunho junto, mas só depois de confirmado: a exclusão recusada devolve o item com o texto.
    const alive = useMemo(() => new Set(data.nodes.map((item) => item.id)), [data.nodes])
    if (!saving && [...drafts.keys()].some((id) => !alive.has(id))) setDrafts(new Map([...drafts].filter(([id]) => alive.has(id))))

    const preparing = useCampaignChapters(campaign.id, active)
    const chapterActions = useChapterActions(campaign.id)
    const [parts, setParts] = useState<ReadonlyMap<string, PartDraft>>(new Map())
    const setPart = useCallback(
        (id: string, next: PartDraft | null) =>
            setParts((before) => {
                const map = new Map(before)
                if (next) map.set(id, next)
                else map.delete(id)
                return map
            }),
        [setParts],
    )
    const [adjusts, setAdjusts] = useState<ReadonlyMap<string, AdjustDraft>>(new Map())
    const setAdjust = useCallback(
        (id: string, next: AdjustDraft | null) =>
            setAdjusts((before) => {
                const map = new Map(before)
                if (next) map.set(id, next)
                else map.delete(id)
                return map
            }),
        [setAdjusts],
    )
    const [picking, setPicking] = useState<ReadonlySet<string> | null>(null)
    const [setup, setSetup] = useState<{ ids: readonly string[]; before?: ChapterDto["config"] } | null>(null)
    const [growth, setGrowth] = useState<TimelineChapters["growth"]>(null)
    /** Capítulo que acabou de ser aplicado e onde estava cada item antes disso. */
    const [applied, setApplied] = useState<{ chapterId: string; before: ReadonlyMap<string, string | null> } | null>(null)
    if (applied) {
        setApplied(null)
        setGrowth({ chapterId: applied.chapterId, order: new Map([...grownIn(plain.tree, applied.chapterId, applied.before)].map((id, i) => [id, i])) })
    }
    useEffect(() => {
        if (!growth) return
        // Depois disso, voltar a um trecho do mapa não repete a entrada.
        const timer = setTimeout(() => setGrowth(null), GROWTH_MS)
        return () => clearTimeout(timer)
    }, [growth])
    const list = preparing.data
    const review = viewing === null ? location.prep : null
    const openReview = useCallback((id: string) => go({ prep: id, tab: null, proposal: null }), [go])
    const leaveReview = (item: string) => {
        setFocus({ id: item, on: "heading" })
        go({ prep: null, tab: null, proposal: null, item, divergence: null })
    }
    const adjusting = viewing === null && !review ? location.adjust : null
    const leaveAdjusts = (changed: readonly string[]) => {
        go({ adjust: null })
        const ids = [...new Set(changed)].filter((id) => plain.tree.byId.has(id))
        if (ids.length) setGrowth({ chapterId: "", order: new Map(ids.map((id, i) => [id, i])), pulse: true })
    }
    /** O plano de hoje está na tela, e não uma revisão, os ajustes ou uma versão antiga. */
    const onPlan = active && viewing === null && !review && !adjusting
    usePreparationView("timeline", { active, ready: true, elements: onPlan ? model.content.nodes.length : null })
    useSceneShown(onPlan && node ? node.id : null)
    usePreparationUse("preparacao_mapa_usado", onPlan && mode === "mapa")
    usePreparationUse("preparacao_linha_usada", onPlan && mode === "linha")
    usePreparationUse("preparacao_lista_usada", onPlan && mode === "lista")
    /** A sessão do item aberto. Na comparação com a história, as marcas dos caminhos saem de cena. */
    const session = node && [node, ...plain.tree.ancestorsOf(node.id)].find((item) => item.kind === "session")
    const routes = useTimelineRoutes(campaign.id, onPlan && !comparison.on && session ? session.id : null)
    const startPicking = () => {
        open(null)
        setPicking(new Set())
    }
    const chapters = useMemo<TimelineChapters | null>(() => {
        if (viewing !== null || !list) return null
        const runs = new Map(list.runs.map((run) => [run.chapterId, run]))
        return {
            runs,
            editable: editable && list.canEdit,
            prepare: (ids) => setSetup({ ids }),
            review: openReview,
            picking,
            pick: (id) => {
                const chapter = chapterOf(plain.tree, id)
                if (!chapter || !picking) return
                const next = new Set(picking)
                if (next.delete(chapter.id)) return setPicking(next)
                if (!canPrepare(chapter, plain.facts)) return void toast.info(`“${chapter.title}” já aconteceu e não pode ser preparado.`)
                if (runs.get(chapter.id)?.state === "running") return void toast.info(`“${chapter.title}” já está sendo preparado.`)
                if (next.size >= CHAPTER_LIMITS.batch) return void toast.info(`Prepare até ${CHAPTER_LIMITS.batch} capítulos por vez.`)
                setPicking(next.add(chapter.id))
            },
            growth,
            target: list.pacing?.minutes ?? null,
        }
    }, [viewing, list, editable, openReview, picking, plain.tree, plain.facts, growth, setSetup, setPicking])

    const [leaving, setLeaving] = useUnsavedGuard(drafts.size > 0 || parts.size > 0 || adjusts.size > 0)

    const panelClass = mode !== "lista" && wide ? "absolute inset-y-2 right-2 z-20 w-96 shadow-2xl" : wide ? "sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] max-h-[80dvh]" : ""
    const aside = comparing?.opened ? <DivergencePanel key={comparing.opened.key} view={comparing} onClose={close} className={panelClass} /> : comparing?.ghost ? <GhostPanel key={comparing.ghost} view={comparing} id={comparing.ghost} onClose={close} className={panelClass} /> : null
    const panel = aside ?? (node && (
        <TimelineModelProvider value={shown}>
            <PlanItemPanel
                key={`${node.id}:${viewing}`}
                node={node}
                draft={draft}
                saving={sending === node.id}
                error={errors.get(node.id) ?? null}
                focus={focus?.id === node.id ? focus.on : null}
                onChange={(changes, picked) => change(node.id, changes, picked)}
                onSave={() => void save(node.id)}
                onDiscard={() => {
                    setDraft(node.id, null)
                    fail(node.id, null)
                }}
                onClose={close}
                className={panelClass}
            />
        </TimelineModelProvider>
    ))

    const target = dialog && "id" in dialog ? data.nodes.find((item) => item.id === dialog.id) : undefined
    /** O plano pode estar vazio e a história, não: o que decide é o que há para mostrar. */
    const empty = !model.content.nodes.length
    const comparable = viewing === null && (!empty || comparison.on || data.originalVersion !== null || Boolean(comparing?.data.steps.length))
    const surface = cn("h-[min(72dvh,760px)] min-h-96", !wide && panel && "h-[42dvh] min-h-72")
    return (
        <TimelineModelProvider value={model}>
            <TimelineActionsProvider value={actions}>
                <TimelineChaptersProvider value={chapters}>
                    <ComparisonProvider value={comparing}>
                    <TimelineRoutesProvider value={comparison.on ? null : routes}>
                        <div ref={ref}>
                            {review && list ? (
                                <ChapterReview
                                    key={review}
                                    campaign={campaign}
                                    navigation={navigation}
                                    chapterId={review}
                                    chapters={list}
                                    actions={chapterActions}
                                    drafts={parts}
                                    setDraft={setPart}
                                    onLeave={leaveReview}
                                    // `data` é o plano de quando o mestre confirmou: é com ele que se vê o que é novo.
                                    onApplied={() => {
                                        setApplied({ chapterId: review, before: new Map(data.nodes.map((item) => [item.id, item.parentId])) })
                                        leaveReview(review)
                                    }}
                                    onPrepare={(before) => setSetup({ ids: [review], before })}
                                />
                            ) : review && !preparing.isError ? (
                                <TimelineSkeleton />
                            ) : adjusting ? (
                                <ReconcileReview
                                    campaign={campaign}
                                    item={adjusting === "sim" ? null : adjusting}
                                    drafts={adjusts}
                                    setDraft={setAdjust}
                                    onLeave={leaveAdjusts}
                                    onVersion={(number) => {
                                        go({ adjust: null })
                                        setViewing(number)
                                    }}
                                />
                            ) : (
                                <div ref={root} className="space-y-3">
                                    {location.fromNetwork && (
                                        <Button size="sm" variant="ghost" onClick={() => go({ area: "rede", fromNetwork: false })}>
                                            <ArrowLeft aria-hidden /> Voltar à rede
                                        </Button>
                                    )}
                                    <TimelineToolbar mode={mode} entity={location.entity} saving={saving} refreshing={query.isFetching && !saving} comparing={comparison.on} onCompare={comparable ? comparison.toggle : null} onMode={(view) => go({ view })} onEntity={(entity) => go({ entity })} onPick={startPicking} />
                                    <PickBar onCancel={() => setPicking(null)} />
                                    {query.isError && (
                                        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                                            <span className="mr-auto">Não foi possível atualizar o plano. O que está na tela pode estar desatualizado.</span>
                                            <Button size="sm" variant="ghost" onClick={() => void query.refetch()} disabled={query.isFetching}>
                                                Tentar de novo
                                            </Button>
                                        </div>
                                    )}
                                    {campaign.status !== "active" && (
                                        <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/70">
                                            Campanha arquivada: a linha do tempo está disponível só para consulta.
                                        </p>
                                    )}
                                    {viewing !== null && (
                                        <div role="status" data-testid="timeline-version" className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-sm text-white">
                                            <Eye className="size-4 shrink-0 text-primary" aria-hidden />
                                            <span className="mr-auto min-w-0">{old ? `Vendo “${versionTitle(old)}”, de ${versionDate(old.createdAt)}. Só leitura.` : version.isError ? "Não foi possível abrir a versão." : "Abrindo a versão…"}</span>
                                            {version.isError && (
                                                <Button size="sm" variant="ghost" onClick={() => void version.refetch()} disabled={version.isFetching}>
                                                    Tentar de novo
                                                </Button>
                                            )}
                                            {old && data.canEdit && campaign.status === "active" && (
                                                <Button size="sm" variant="outline" onClick={() => setRestoring(true)}>
                                                    Restaurar
                                                </Button>
                                            )}
                                            <Button size="sm" onClick={() => setViewing(null)}>
                                                Voltar ao plano atual
                                            </Button>
                                        </div>
                                    )}
                                    {viewing !== null && !old ? (
                                        !version.isError && <TimelineSkeleton />
                                    ) : (
                                        <>
                                            {preparing.isError && viewing === null && (
                                                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                                                    <span className="mr-auto">Não foi possível carregar a preparação dos capítulos.</span>
                                                    <Button size="sm" variant="ghost" onClick={() => void preparing.refetch()} disabled={preparing.isFetching}>
                                                        Tentar de novo
                                                    </Button>
                                                </div>
                                            )}
                                            {list && viewing === null && <ChapterRuns available={list.ai.available} editable={editable && list.canEdit} actions={chapterActions} onReview={openReview} />}
                                            {comparison.on &&
                                                (comparing ? (
                                                    <CompareBar editable={canEdit} onAdjust={() => go({ adjust: "sim" })} />
                                                ) : comparison.query.isError ? (
                                                    <ErrorState card size="sm" title="Não foi possível comparar a história com o plano." description={apiErrorMessage(comparison.query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void comparison.query.refetch()} isRetrying={comparison.query.isFetching} />
                                                ) : (
                                                    <CompareSkeleton />
                                                ))}
                                            <StoryPanel />
                                            <LooseFacts />
                                            {!empty && !plain.content.nodes.length && (
                                                <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/70">
                                                    <span className="mr-auto">O plano atual está vazio. O que aparece aqui já foi vivido ou estava no plano original.</span>
                                                    {editable && (
                                                        <>
                                                            <Button size="sm" variant="ghost" onClick={() => go({ area: "estruturar" })}>
                                                                Estruturar com IA
                                                            </Button>
                                                            <Button size="sm" variant="outline" onClick={() => actions.add("chapter", null)}>
                                                                Criar capítulo
                                                            </Button>
                                                        </>
                                                    )}
                                                </div>
                                            )}
                                            <PreparationState
                                                status={empty ? "empty" : "ready"}
                                                loading={null}
                                                empty={{
                                                    icon: Route,
                                                    title: "A história ainda não tem um plano.",
                                                    description: editable ? "Comece por um capítulo e coloque dentro dele sessões, cenas e marcos. Só você vê o que está aqui." : "Nenhum capítulo foi planejado.",
                                                    action: editable ? { label: "Criar primeiro capítulo", onClick: () => actions.add("chapter", null) } : undefined,
                                                    secondaryAction: editable ? { label: "Estruturar com IA", onClick: () => go({ area: "estruturar" }) } : undefined,
                                                }}
                                            >
                                                {mode !== "lista" ? (
                                                    <div className="space-y-3">
                                                        {mode === "mapa" ? (
                                                            <TimelineCanvas key={viewing ?? "atual"} selected={selected} start={start} right={wide && panel ? PANEL : 0} className={surface}>
                                                                {wide && panel}
                                                            </TimelineCanvas>
                                                        ) : (
                                                            <TimelineLine key={viewing ?? "atual"} ref={line} selected={selected} right={wide && panel ? PANEL : 0} memory={cameras} memoryKey={String(viewing ?? "atual")} className={surface}>
                                                                {wide && panel}
                                                            </TimelineLine>
                                                        )}
                                                        {!wide && panel}
                                                        <TimelineLegend line={mode === "linha"} />
                                                    </div>
                                                ) : wide ? (
                                                    <div className={cn("grid items-start gap-3", panel && "grid-cols-[minmax(0,1fr)_24rem]")}>
                                                        <TimelineList selected={selected} />
                                                        {panel}
                                                    </div>
                                                ) : (
                                                    <>
                                                        <div hidden={Boolean(panel)}>
                                                            <TimelineList selected={selected} />
                                                        </div>
                                                        {panel}
                                                    </>
                                                )}
                                            </PreparationState>
                                            {comparison.on && comparing && <DivergenceList />}
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                        {setup && list && (
                            <ChapterSetup
                                campaignId={campaign.id}
                                ids={setup.ids}
                                chapters={list}
                                actions={chapterActions}
                                freedom={setup.before?.freedom}
                                guidance={setup.before?.guidance}
                                onClose={() => setSetup(null)}
                                onStarted={() => {
                                    setSetup(null)
                                    setPicking(null)
                                }}
                            />
                        )}
                        <TimelineModelProvider value={shown}>
                            {menu && <PlanItemMenu key={`${menu.id}:${menu.x}:${menu.y}`} state={menu} onClose={() => setMenu(null)} />}
                            {editable && target && dialog?.type === "move" && <MoveDialog node={target} onClose={() => ask(null)} />}
                            {editable && target && dialog?.type === "connect" && <ConnectDialog node={target} onClose={() => ask(null)} />}
                            {editable && target && dialog?.type === "split" && <SplitChapterDialog node={target} onClose={() => ask(null)} />}
                            {editable && target && dialog?.type === "remove" && <RemoveDialog node={target} onClose={() => ask(null)} />}
                            {editable && dialog?.type === "fact" && <FactDialog entryId={dialog.entryId} onClose={() => ask(null)} />}
                            {editable && dialog?.type === "arcs" && <ArcsDialog onClose={() => ask(null)} />}
                            {editable && dialog?.type === "story" && <StoryDialog onClose={() => ask(null)} />}
                        </TimelineModelProvider>
                        {dialog?.type === "versions" && (
                            <VersionsDialog
                                actions={versions}
                                onClose={() => ask(null)}
                                onView={(number) => {
                                    ask(null)
                                    setViewing(number)
                                }}
                            />
                        )}
                        {restoring && old && (
                            <RestoreDialog
                                version={old}
                                pending={versions.restore.isPending}
                                onClose={() => setRestoring(false)}
                                onConfirm={() => versions.restore.mutate(old.version, { onSuccess: () => setViewing(null), onSettled: () => setRestoring(false) })}
                            />
                        )}
                        <ConfirmDialog
                            open={leaving !== null}
                            onOpenChange={(next) => !next && setLeaving(null)}
                            title="Descartar alterações não salvas?"
                            description="Há textos da linha do tempo, da preparação de um capítulo ou dos ajustes que ainda não foram salvos. Se fechar agora, eles serão perdidos."
                            confirmLabel="Descartar e fechar"
                            variant="destructive"
                            onConfirm={() => {
                                setDrafts(new Map())
                                setParts(new Map())
                                setAdjusts(new Map())
                                setLeaving(null)
                                leaving?.()
                            }}
                        />
                    </TimelineRoutesProvider>
                    </ComparisonProvider>
                </TimelineChaptersProvider>
            </TimelineActionsProvider>
        </TimelineModelProvider>
    )
}
