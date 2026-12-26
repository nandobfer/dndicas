"use client"

import { useEffect, useEffectEvent, useRef, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowUp, Ban, Check, GitCompareArrows, MapPinned, Plus, Timer, TriangleAlert, Users } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { useRoutesShown } from "../../../hooks/usePreparationTelemetry"
import type { RouteDrafts } from "../../../hooks/useRouteDrafts"
import { useSessionRouteActions, useSessionRoutes, type SessionRouteActions } from "../../../hooks/useSessionRoutes"
import { isEditableRoute, ROUTE_HINTS, ROUTE_LABELS, ROUTE_LIMITS, type RouteKey } from "../../../session-routes/constants"
import { alignedScenes, differences, isDifferent, stepDifference } from "../../../session-routes/diff"
import type { RouteDto, SessionRoutesDto } from "../../../session-routes/dto"
import type { RouteIssue, RouteSceneView } from "../../../session-routes/types"
import { timeText } from "../../../session-prep/timing"
import type { Campaign } from "../../../types"
import { CheckboxField } from "../../CheckboxField"
import { plural } from "../materials/materials-ui"
import type { PreparationNavigation } from "../preparation-navigation"
import { PreparationLoading } from "../PreparationSkeletons"
import { PreparationToolbar } from "../PreparationToolbar"
import { useWidth, WIDE } from "../timeline/useWidth"
import { ClueRescue } from "./ClueRescue"
import { Proposal } from "./Proposal"
import { minutesText, RouteModeBadge, RouteSelector } from "./routes-ui"
import { RoutesProvider, useRoutes, type RoutesScope } from "./routes-context"
import { ExtraForm, SceneDetail } from "./SceneDetail"

interface PageProps {
    campaign: Campaign
    navigation: PreparationNavigation
    sessionId: string
    /** O caminho à vista, que mora no endereço. */
    current: RouteKey
    texts: RouteDrafts
    /** A cena aberta, guardada por quem continua montado ao voltar para o roteiro. */
    selected: string | null
    onSelect: (scene: string | null) => void
    /** A cena aberta apareceu neste caminho. `extra`: ela ainda não está no roteiro. */
    onShown: (key: RouteKey, extra: boolean) => void
}

/** Essencial, Planejado e Estendido lado a lado (DND-175): o mestre compara, ajusta e escolhe qual a noite segue. */
export function RoutesPage(props: PageProps) {
    const { campaign, navigation, sessionId } = props
    const query = useSessionRoutes(campaign.id, sessionId)
    const actions = useSessionRouteActions(campaign.id, sessionId)
    const back = useRef<HTMLButtonElement>(null)
    useEffect(() => back.current?.focus({ preventScroll: true }), [])
    const gone = query.isError && lostAccess(query.error)
    useRoutesShown(sessionId, Boolean(query.data) && !gone, query.error)
    return (
        <section aria-label="Caminhos de duração" data-testid="routes-page" className="space-y-4">
            <Button ref={back} size="sm" variant="ghost" onClick={() => navigation.go({ routes: null })}>
                <ArrowLeft aria-hidden /> Voltar ao roteiro
            </Button>
            {gone ? (
                <EmptyState card size="sm" title="Sessão não encontrada" description="Ela pode ter saído do plano ou sido unida a outra." />
            ) : query.data ? (
                <Comparison {...props} dto={query.data} actions={actions} refreshing={query.isFetching} stale={query.isError} onRetry={() => void query.refetch()} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível abrir os caminhos." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <PreparationLoading label="Carregando os caminhos">
                    <Skeleton className="h-14 w-full rounded-2xl" />
                    {[0, 1, 2, 3].map((row) => (
                        <Skeleton key={row} className="h-20 w-full rounded-xl" />
                    ))}
                </PreparationLoading>
            )}
        </section>
    )
}

const totalOf = ({ timing }: RouteDto) => timing.required + timing.optional
const cellId = (route: RouteKey, scene: string) => `route-${route}-${scene}`

function Comparison({ campaign, navigation, sessionId, current, texts, selected: remembered, onSelect: select, onShown, dto, actions, refreshing, stale, onRetry }: PageProps & { dto: SessionRoutesDto; actions: SessionRouteActions; refreshing: boolean; stale: boolean; onRetry: () => void }) {
    const [width, measure] = useWidth()
    const wide = width >= WIDE
    const root = useRef<HTMLDivElement>(null)
    const [only, setOnly] = useState(false)
    const [said, say] = useState("")
    const route = dto.routes.find((row) => row.key === current)!
    const editable = dto.canEdit && campaign.status === "active" && route.run?.running !== "route"
    const compared = wide ? dto.routes.filter((row) => row.started) : [route]
    const order = alignedScenes(dto.routes.map((row) => row.scenes))
    const changed = differences(compared.map((row) => row.scenes))
    const names = new Map(dto.routes.flatMap((row) => row.scenes.map((scene) => [scene.id, scene.title] as const)))
    // Ela pode ter saído do roteiro enquanto a comparação estava fechada.
    const selected = remembered && names.has(remembered) ? remembered : null
    const visible = order.filter((id) => (only ? changed.includes(id) : wide || route.scenes.some((scene) => scene.id === id)))

    const go = (key: RouteKey) => navigation.go({ routes: key })
    /** Espera a cena aparecer: o filtro ou o caminho podem ter acabado de mudar. */
    const reach = (key: RouteKey, scene: string, focus: boolean) =>
        requestAnimationFrame(() => {
            const cell = root.current?.querySelector<HTMLElement>(`[id="${cellId(key, scene)}"]`)
            if (focus) cell?.focus({ preventScroll: true })
            cell?.scrollIntoView({ block: "center" })
        })
    const back = useEffectEvent(() => {
        if (selected) reach(current, selected, true)
    })
    useEffect(() => back(), [])
    const show = (scene: string) => {
        if (!changed.includes(scene)) setOnly(false)
        select(scene)
        reach(current, scene, true)
    }
    const step = (to: 1 | -1, focus: boolean) => {
        const next = stepDifference(order, changed, selected, to)
        if (!next) return
        // A diferença pode ser de outro caminho: abre num em que ela existe.
        const own = route.scenes.find((scene) => scene.id === next)
        const key = own && isDifferent(own) ? current : (compared.find((row) => row.scenes.some((scene) => scene.id === next && isDifferent(scene)))?.key ?? current)
        if (key !== current) go(key)
        select(next)
        say(`Diferença ${changed.indexOf(next) + 1} de ${changed.length}: ${names.get(next)}, ${ROUTE_LABELS[key]}`)
        reach(key, next, focus)
    }

    const mine = [...texts.drafts.values()].filter((draft) => draft.sessionId === sessionId)
    /** Cenas começadas aqui e ainda não salvas. */
    const started = current === "extended" ? mine.flatMap((draft) => (draft.kind === "extra" && draft.base === null && !route.scenes.some((scene) => scene.id === draft.id) ? [draft.value] : [])) : []
    /** Textos de cenas que saíram do caminho enquanto o mestre escrevia. */
    const lost = mine.filter((draft) => draft.route === current && draft.kind !== "clue" && draft.base !== null && !route.scenes.some((scene) => scene.id === draft.id))
    const add = () => {
        const id = randomId()
        const last = dto.routes.find((row) => row.key === "planned")!.scenes.findLast((scene) => !scene.out)
        const value = { id, title: "", summary: "", text: "", minutes: null, after: last?.id ?? null, involved: [], sceneId: null, imageId: null, locked: false }
        texts.set({ kind: "extra", sessionId, route: "extended", id, title: "Nova cena", value, base: null })
        requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>(`[data-new-scene="${id}"] input`)?.focus())
    }
    const extras = route.scenes.filter((scene) => scene.extra).length + started.length

    const scope: RoutesScope = { dto, route, key: current, editable, actions, texts, sceneOf: (id) => route.scenes.find((scene) => scene.id === id), show }
    const cell = (row: RouteDto, id: string) => {
        const scene = row.scenes.find((view) => view.id === id)
        return <SceneCell key={row.key} route={row} scene={scene} dto={dto} alone={!wide} selected={selected === id && row.key === current} unsaved={mine.some((draft) => draft.route === row.key && draft.id === id)} onOpen={() => (row.key === current ? select(selected === id ? null : id) : (go(row.key), select(id)))} />
    }
    const opened = selected ? route.scenes.find((scene) => scene.id === selected) : undefined
    const openedId = opened?.id
    const pending = Boolean(opened?.extra)
    const shown = useEffectEvent(() => onShown(current, pending))
    useEffect(() => {
        if (openedId) shown()
    }, [openedId, current, pending])
    // A que saiu de todos os caminhos é esquecida. A que só falta no caminho à vista continua guardada.
    const gone = remembered !== null && selected === null
    const forget = useEffectEvent(() => select(null))
    useEffect(() => {
        if (gone) forget()
    }, [gone])
    return (
        <RoutesProvider value={scope}>
            <div ref={measure} className="space-y-4">
                <PreparationToolbar
                    icon={Timer}
                    title={dto.session.title}
                    refreshing={refreshing}
                    actions={
                        <>
                            <CheckboxField checked={only} onChange={setOnly} className="pointer-coarse:min-h-11">
                                Só diferenças
                            </CheckboxField>
                            <Button size="sm" variant="outline" disabled={!changed.length} title="Alt + seta para cima" onClick={() => step(-1, false)}>
                                <ArrowUp aria-hidden /> Diferença anterior
                            </Button>
                            <Button size="sm" variant="outline" disabled={!changed.length} title="Alt + seta para baixo" onClick={() => step(1, false)}>
                                <ArrowDown aria-hidden /> Próxima diferença
                            </Button>
                        </>
                    }
                />
                <p role="status" className="sr-only">
                    {said}
                </p>
                {stale && (
                    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                        <span className="mr-auto">Não foi possível atualizar. O que está na tela pode ser antigo.</span>
                        <Button size="sm" variant="ghost" onClick={onRetry} disabled={refreshing}>
                            Tentar de novo
                        </Button>
                    </div>
                )}
                {dto.blocked && !dto.closed && (
                    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-100">
                        <span className="min-w-0 flex-1 basis-60 break-words">
                            O roteiro mudou, e o {ROUTE_LABELS[dto.chosen]}, em uso nesta sessão, não serve mais: a partida não começa assim. {dto.blocked}
                        </span>
                        {current !== dto.chosen && (
                            <Button size="sm" variant="ghost" onClick={() => go(dto.chosen)}>
                                Abrir o {ROUTE_LABELS[dto.chosen]}
                            </Button>
                        )}
                    </div>
                )}
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <RouteSelector value={current} chosen={dto.chosen} timeOf={(key) => timeOf(dto.routes.find((row) => row.key === key)!)} onChange={go} />
                    <Choose />
                </div>
                <Summary />
                {isEditableRoute(current) && <Proposal key={current} route={current} />}
                <Issues />
                {lost.map((draft) => (
                    <div key={draft.id} role="alert" className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                        <p>“{draft.title}” saiu deste caminho. O que você escreveu ainda está aqui:</p>
                        <p className="whitespace-pre-line break-words text-white/80">{draft.kind === "extra" ? [draft.value.title, draft.value.summary, draft.value.text].filter(Boolean).join("\n") : draft.kind === "scene" && [draft.value.how, draft.value.transition].filter(Boolean).join("\n")}</p>
                        <Button size="sm" variant="ghost" onClick={() => texts.drop(`${draft.sessionId}:${draft.route}:${draft.id}`)}>
                            Descartar
                        </Button>
                    </div>
                ))}
                <div
                    ref={root}
                    className="space-y-3"
                    onKeyDown={(event) => {
                        if (!event.altKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
                        event.preventDefault()
                        step(event.key === "ArrowDown" ? 1 : -1, true)
                    }}
                >
                    {wide && (
                        <div className="grid grid-cols-3 gap-2" aria-hidden>
                            {dto.routes.map((row) => (
                                <div key={row.key} className={cn("rounded-xl px-3 py-1 text-sm font-semibold", row.key === current ? "text-white" : "text-white/60")}>
                                    {ROUTE_LABELS[row.key]}
                                </div>
                            ))}
                        </div>
                    )}
                    {visible.length ? (
                        <ol aria-label="Cenas da sessão" className="space-y-2">
                            {visible.map((id) => (
                                <li key={id} className="space-y-2">
                                    <div className={cn("grid gap-2", wide && "grid-cols-3")}>{(wide ? dto.routes : [route]).map((row) => cell(row, id))}</div>
                                    {opened?.id === id && <SceneDetail scene={opened} onClose={() => (select(null), reach(current, id, true))} />}
                                </li>
                            ))}
                        </ol>
                    ) : names.size ? (
                        <EmptyState card size="sm" icon={GitCompareArrows} title="Nenhuma diferença" description={wide ? "Os caminhos estão iguais ao roteiro." : `O ${ROUTE_LABELS[current]} está igual ao roteiro.`} action={{ label: "Mostrar todas as cenas", variant: "outline", onClick: () => setOnly(false) }} />
                    ) : (
                        <EmptyState card size="sm" title="Nenhuma cena ainda" description="Os caminhos partem das cenas do roteiro. Escreva ou prepare a sessão primeiro." action={{ label: "Voltar ao roteiro", variant: "outline", onClick: () => navigation.go({ routes: null }) }} />
                    )}
                    {started.map((extra) => (
                        <section key={extra.id} data-new-scene={extra.id} aria-label="Nova cena do Estendido" className="rounded-2xl border border-emerald-300/40 bg-zinc-950 p-4 text-sm text-white/80">
                            <ExtraForm extra={extra} />
                        </section>
                    ))}
                    {current === "extended" && editable && names.size > 0 && extras < ROUTE_LIMITS.extras && (
                        <Button size="sm" variant="outline" onClick={add}>
                            <Plus aria-hidden /> Nova cena
                        </Button>
                    )}
                </div>
            </div>
        </RoutesProvider>
    )
}

function timeOf(route: RouteDto): string | null {
    if (!route.started) return null
    const total = totalOf(route)
    return total ? timeText(total) : "sem duração"
}

function SceneCell({ route, scene, dto, alone, selected, unsaved, onOpen }: { route: RouteDto; scene: RouteSceneView | undefined; dto: SessionRoutesDto; alone: boolean; selected: boolean; unsaved: boolean; onOpen: () => void }) {
    // Uma cena que este caminho não tem deixa o lugar vazio: as linhas continuam alinhadas.
    if (!scene) return <div className="grid place-items-center rounded-xl border border-dashed border-white/10 p-3 text-xs text-white/50">Não existe no {ROUTE_LABELS[route.key]}</div>
    const links = dto.links[scene.id]
    const people = links?.people.length ?? 0
    const problem = route.issues.some((issue) => issue.sceneId === scene.id)
    const reused = route.key !== "planned" && !scene.out && !scene.extra
    return (
        <button
            type="button"
            id={cellId(route.key, scene.id)}
            aria-expanded={selected}
            aria-label={`${ROUTE_LABELS[route.key]}: ${scene.title}`}
            aria-describedby={`${cellId(route.key, scene.id)}-facts`}
            onClick={onOpen}
            className={cn(
                "min-w-0 space-y-1.5 rounded-xl border bg-white/[0.03] p-3 text-left text-sm text-white/80 outline-none transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/60",
                selected ? "border-primary" : "border-white/10",
                scene.out && "border-dashed opacity-75",
            )}
        >
            <span className={cn("block break-words font-medium text-white", scene.out && "line-through decoration-white/40")}>{scene.title}</span>
            <span id={`${cellId(route.key, scene.id)}-facts`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/60">
                {(route.key !== "planned" || scene.out) && <RouteModeBadge mode={scene.mode} />}
                <span>{minutesText(scene)}</span>
                {!scene.required && <span>opcional</span>}
                {problem && <TriangleAlert className="size-3.5 text-amber-300" role="img" aria-label="com avisos" />}
                {unsaved && <span className="text-amber-200">Texto não salvo</span>}
            </span>
            {!scene.out && (people > 0 || links?.map) && (
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/50">
                    {people > 0 && (
                        <span className="inline-flex items-center gap-1">
                            <Users className="size-3.5" aria-hidden /> {plural(people, ["registro", "registros"])}
                            {reused && (people > 1 ? ", os mesmos" : ", o mesmo")}
                        </span>
                    )}
                    {links?.map && (
                        <span className="inline-flex min-w-0 items-center gap-1 break-words">
                            <MapPinned className="size-3.5 shrink-0" aria-hidden /> {links.map.name}
                            {reused && ", o mesmo mapa"}
                        </span>
                    )}
                </span>
            )}
            {scene.how && <span className={cn("block whitespace-pre-line break-words text-xs", !alone && "line-clamp-3")}>{scene.how}</span>}
            {scene.moved.length > 0 && <span className="block text-xs text-sky-100">Recebe {plural(scene.moved.length, ["pista", "pistas"])} de outra cena</span>}
            {scene.lost.length > 0 && <span className="block text-xs text-amber-200">{plural(scene.lost.length, ["pista fica", "pistas ficam"])} sem ser descoberta{scene.lost.length > 1 && "s"}</span>}
        </button>
    )
}

/** O tempo do caminho à vista contra o que o mestre quer. */
function Summary() {
    const { route, key } = useRoutes()
    const { timing, target } = route
    if (!route.started) return <p className="text-sm text-white/70">{ROUTE_HINTS[key]} Peça uma proposta à IA ou mude as cenas você mesmo.</p>
    const total = totalOf(route)
    return (
        <p className="text-sm text-white/70">
            {ROUTE_HINTS[key]} {total > 0 && <strong className="font-semibold text-white">{timeText(total)}</strong>}
            {total > 0 && target !== null && ` para uma noite de ${timeText(target)}`}
            {total > 0 && "."} {timing.missing > 0 && `${plural(timing.missing, ["cena sem duração", "cenas sem duração"])}: a soma está incompleta.`}
        </p>
    )
}

function Issues() {
    const { route, key, show } = useRoutes()
    if (!route.started || !route.issues.length) return null
    const blocks = route.issues.filter((issue) => issue.level === "block")
    const warns = route.issues.filter((issue) => issue.level === "warn")
    const row = (issue: RouteIssue) => (
        <li key={issue.key} className="space-y-2">
            <p className="flex flex-wrap items-start gap-x-2 gap-y-1">
                <span className="min-w-0 flex-1 basis-60 break-words">{issue.text}</span>
                {issue.sceneId && (
                    <button type="button" className="rounded text-xs underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:py-2" onClick={() => show(issue.sceneId!)}>
                        Ver cena
                    </button>
                )}
            </p>
            {issue.clueId && issue.level === "block" && <ClueRescue clueId={issue.clueId} />}
        </li>
    )
    return (
        <div className="space-y-2">
            {blocks.length > 0 && (
                <section aria-label="O que impede este caminho" className="space-y-2 rounded-2xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-100">
                    <h4 className="flex items-center gap-1.5 font-semibold">
                        <Ban className="size-4" aria-hidden /> O {ROUTE_LABELS[key]} ainda não pode ser usado
                    </h4>
                    <ul className="space-y-3">{blocks.map(row)}</ul>
                </section>
            )}
            {warns.length > 0 && (
                <details className="rounded-2xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100" open={!blocks.length && warns.length < 4 ? true : undefined}>
                    <summary className="cursor-pointer rounded font-semibold outline-none focus-visible:ring-2 focus-visible:ring-primary/60">{plural(warns.length, ["aviso", "avisos"])}</summary>
                    <ul className="space-y-2 pt-2">{warns.map(row)}</ul>
                </details>
            )}
        </div>
    )
}

/** Passa a noite para o caminho à vista. Trocar não apaga nada do roteiro. */
function Choose() {
    const { dto, route, key, editable, actions, texts } = useRoutes()
    const [asking, ask] = useState(false)
    const using = dto.chosen === key && !(dto.stale && key !== "planned")
    const adding = route.scenes.filter((scene) => scene.extra && !scene.out)
    const unsaved = [...texts.drafts.values()].some((draft) => draft.sessionId === dto.session.id && draft.route === key)
    const blocked = route.issues.some((issue) => issue.level === "block")
    const reason = dto.closed ?? (!route.started ? null : blocked ? "Resolva o que impede este caminho antes de usá-lo." : unsaved ? "Salve ou descarte os textos deste caminho antes de usá-lo." : null)
    if (using && dto.blocked) return null
    if (using)
        return (
            <p role="status" className="flex items-center gap-1.5 text-sm text-emerald-200">
                <Check className="size-4" aria-hidden /> A sessão segue este caminho
            </p>
        )
    const choose = async () => {
        await actions.choose(key)
        ask(false)
    }
    return (
        <div className="space-y-1">
            <Button disabled={!editable || !route.started || reason !== null || actions.busy} onClick={() => (adding.length ? ask(true) : void choose())}>
                <Check aria-hidden /> {dto.chosen === key ? "Usar com os ajustes" : "Usar este caminho"}
            </Button>
            {reason && <p className="max-w-72 text-xs text-amber-200">{reason}</p>}
            {!reason && dto.chosen === key && <p className="max-w-72 text-xs text-amber-200">Você mudou o caminho depois de escolhê-lo. Os ajustes ainda não valem para a sessão.</p>}
            <ConfirmDialog
                open={asking}
                onOpenChange={ask}
                title={`Usar o ${ROUTE_LABELS[key]}?`}
                description="Estas cenas entram no plano como opcionais. O Planejado continua como está."
                items={adding.map((scene) => scene.title)}
                confirmLabel="Usar este caminho"
                pending={actions.busy}
                onConfirm={() => void choose()}
            />
        </div>
    )
}
