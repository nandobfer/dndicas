"use client"

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Eye, Route } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { ErrorState } from "@/components/ui/error-state"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { useCampaignPlan, useCampaignPlanVersion, useCampaignPlanVersionActions } from "../../../hooks/useCampaignPlan"
import type { JournalMentionDto } from "../../../journal/types"
import { branchCommands } from "../../../plan/commands"
import type { PlanKind } from "../../../plan/constants"
import { planIssues } from "../../../plan/reachability"
import { planChangesSchema, type PlanChanges } from "../../../plan/schema"
import type { CampaignPlanDto } from "../../../plan/types"
import type { Campaign } from "../../../types"
import { PreparationCloseGuard } from "../../table/PreparationWindow"
import { PreparationState } from "../PreparationState"
import type { PreparationNavigation } from "../preparation-navigation"
import { ArcsDialog } from "./ArcsDialog"
import { LooseFacts } from "./LooseFacts"
import { ConnectDialog, FactDialog, MoveDialog, RemoveDialog, SplitChapterDialog } from "./PlanDialogs"
import { PlanItemMenu, type MenuState } from "./PlanItemMenu"
import { PlanItemPanel } from "./PlanItemPanel"
import { TimelineActionsProvider, TimelineModelProvider, useTimelineModel, type TimelineActions, type TimelineDialog, type TimelineDraft, type TimelineSource } from "./timeline-context"
import { NEW_TITLES } from "./timeline-ui"
import { TimelineLine, type TimelineLineHandle } from "./line/TimelineLine"
import type { LineCamera } from "./line/useLineCamera"
import { TimelineCanvas } from "./TimelineCanvas"
import { TimelineLegend } from "./TimelineLegend"
import { TimelineList } from "./TimelineList"
import { TimelineSkeleton } from "./TimelineSkeleton"
import { TimelineToolbar } from "./TimelineToolbar"
import { RestoreDialog, VersionsDialog, versionDate, versionTitle } from "./VersionsDialog"

/** Abaixo disto a lista é o padrão, e o painel toma o lugar dela em vez de ficar ao lado. */
const WIDE = 900
/** O painel (24rem) e a margem dele, sobre o mapa. */
const PANEL = 392

/** Largura do espaço que a tela tem, não da janela: na mesa ela mora numa janela estreita. */
function useWidth() {
    const [width, setWidth] = useState(0)
    const [element, ref] = useState<HTMLDivElement | null>(null)
    useLayoutEffect(() => {
        if (!element) return
        // Com a aba oculta não há largura: vale a última.
        const measure = () => element.clientWidth && setWidth(element.clientWidth)
        measure()
        if (typeof ResizeObserver === "undefined") return
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
    }, [element])
    return [width, ref] as const
}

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
    return (
        <div className="pt-4">
            {plan.plan ? (
                <Timeline campaign={campaign} navigation={navigation} data={plan.plan} plan={plan} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível carregar a linha do tempo." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <TimelineSkeleton />
            )}
        </div>
    )
}

function Timeline({ campaign, navigation, data, plan }: { campaign: Campaign; navigation: PreparationNavigation; data: CampaignPlanDto; plan: ReturnType<typeof useCampaignPlan> }) {
    const { location, go } = navigation
    const { run, keep, saving, query } = plan
    const [viewing, setViewing] = useState<number | null>(null)
    const version = useCampaignPlanVersion(campaign.id, viewing)
    const versions = useCampaignPlanVersionActions(campaign.id, data.revision, keep)
    const old = viewing === null ? undefined : version.data
    const source = useMemo<TimelineSource>(() => (old ? { ...old, issues: planIssues(old) } : data), [old, data])
    const model = useTimelineModel(source, location.entity)
    const editable = data.canEdit && campaign.status === "active" && viewing === null

    const [width, ref] = useWidth()
    const wide = width >= WIDE
    const mode = location.view ?? (wide ? "mapa" : "lista")
    const node = location.item ? model.tree.byId.get(location.item) : undefined
    const selected = node?.id ?? null

    const key = focusKey(campaign.me.userId, campaign.id)
    const [remembered] = useState(() => lastFocus(key))
    useEffect(() => {
        if (!selected || viewing !== null) return
        try {
            window.localStorage.setItem(key, selected)
        } catch {
            /* Sem armazenamento, a tela só não lembra o último item. */
        }
    }, [key, selected, viewing])
    const start = remembered && model.tree.byId.has(remembered) ? remembered : data.currentNodeId

    const [drafts, setDrafts] = useState<ReadonlyMap<string, TimelineDraft>>(new Map())
    const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())
    const [menu, setMenu] = useState<MenuState | null>(null)
    const [dialog, ask] = useState<TimelineDialog | null>(null)
    const [restoring, setRestoring] = useState(false)
    const [leaving, setLeaving] = useState<(() => void) | null>(null)
    const [focus, setFocus] = useState<{ id: string; on: "heading" | "title" } | null>(null)
    const root = useRef<HTMLDivElement>(null)
    const line = useRef<TimelineLineHandle>(null)
    /** O trecho da Linha que estava na tela, por versão do plano: trocar de modo e voltar não perde o lugar. */
    const [cameras] = useState(() => new Map<string, LineCamera>())

    const open = useCallback(
        (id: string | null, take = true) => {
            setFocus(id && take ? { id, on: "heading" } : null)
            go({ item: id })
        },
        [go],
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
            go({ item: id })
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
            unsaved,
        }
    }, [campaign, editable, data, run, open, go, unsaved, setMenu, ask])

    const draft = selected && viewing === null ? drafts.get(selected) : undefined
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

    const guardRef = useContext(PreparationCloseGuard)
    const dirty = drafts.size > 0
    useLayoutEffect(() => {
        if (!guardRef || !dirty) return
        const hold = (closeWindow: () => void) => setLeaving(() => closeWindow)
        guardRef.current = hold
        return () => {
            if (guardRef.current === hold) guardRef.current = null
        }
    }, [guardRef, dirty])
    useEffect(() => {
        if (!dirty) return
        const warn = (event: BeforeUnloadEvent) => event.preventDefault()
        window.addEventListener("beforeunload", warn)
        return () => window.removeEventListener("beforeunload", warn)
    }, [dirty])

    const panel = node && (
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
            className={mode !== "lista" && wide ? "absolute inset-y-2 right-2 z-20 w-96 shadow-2xl" : wide ? "sticky top-2 max-h-[80dvh]" : ""}
        />
    )

    const target = dialog && "id" in dialog ? data.nodes.find((item) => item.id === dialog.id) : undefined
    const empty = !model.content.nodes.length
    const surface = cn("h-[min(72dvh,760px)] min-h-96", !wide && panel && "h-[42dvh] min-h-72")
    return (
        <TimelineModelProvider value={model}>
            <TimelineActionsProvider value={actions}>
                <div ref={ref}>
                    <div ref={root} className="space-y-3">
                        <TimelineToolbar mode={mode} entity={location.entity} saving={saving} refreshing={query.isFetching && !saving} onMode={(view) => go({ view })} onEntity={(entity) => go({ entity })} />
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
                                <LooseFacts />
                                <PreparationState
                                    status={empty ? "empty" : "ready"}
                                    loading={null}
                                    empty={{
                                        icon: Route,
                                        title: "A história ainda não tem um plano.",
                                        description: editable ? "Comece por um capítulo e coloque dentro dele sessões, cenas e marcos. Só você vê o que está aqui." : "Nenhum capítulo foi planejado.",
                                        action: editable ? { label: "Criar primeiro capítulo", onClick: () => actions.add("chapter", null) } : undefined,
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
                            </>
                        )}
                    </div>
                </div>
                {menu && <PlanItemMenu key={`${menu.id}:${menu.x}:${menu.y}`} state={menu} onClose={() => setMenu(null)} />}
                {editable && target && dialog?.type === "move" && <MoveDialog node={target} onClose={() => ask(null)} />}
                {editable && target && dialog?.type === "connect" && <ConnectDialog node={target} onClose={() => ask(null)} />}
                {editable && target && dialog?.type === "split" && <SplitChapterDialog node={target} onClose={() => ask(null)} />}
                {editable && target && dialog?.type === "remove" && <RemoveDialog node={target} onClose={() => ask(null)} />}
                {editable && dialog?.type === "fact" && <FactDialog entryId={dialog.entryId} onClose={() => ask(null)} />}
                {editable && dialog?.type === "arcs" && <ArcsDialog onClose={() => ask(null)} />}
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
                    description="Há textos da linha do tempo que ainda não foram salvos. Se fechar agora, eles serão perdidos."
                    confirmLabel="Descartar e fechar"
                    variant="destructive"
                    onConfirm={() => {
                        setDrafts(new Map())
                        setLeaving(null)
                        leaving?.()
                    }}
                />
            </TimelineActionsProvider>
        </TimelineModelProvider>
    )
}
