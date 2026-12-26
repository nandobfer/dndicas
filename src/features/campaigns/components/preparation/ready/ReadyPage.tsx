"use client"

import { lazy, Suspense, useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, ArrowLeft, Check, CircleDashed, ClipboardCheck, DoorOpen, ExternalLink, Eye, Loader2, Lock, Map as MapIcon, RefreshCw, Sparkles, type LucideIcon } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useCampaignReady, useReadyActions, type ReadyActions } from "../../../hooks/useCampaignReady"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { rememberShield } from "../../../hooks/useShieldState"
import { requestOpenShield } from "../../../play/open-shield"
import { READY_KIND_LABELS, READY_KINDS, READY_STATE_LABELS, type ReadyKind, type ReadyState } from "../../../ready/constants"
import type { ReadyDto, ReadyItemDto } from "../../../ready/dto"
import { countStates, isAttention, pendingOf } from "../../../ready/rules"
import { campaignRoutes } from "../../../routes"
import { ROUTE_LABELS } from "../../../session-routes/constants"
import type { Campaign } from "../../../types"
import { OpeningStatus } from "../../maps/CampaignMaps"
import { plural } from "../materials/materials-ui"
import type { PreparationNavigation } from "../preparation-navigation"
import { PreparationLoading } from "../PreparationSkeletons"
import { PreparationToolbar } from "../PreparationToolbar"
import { PrepareAllDialog } from "./PrepareAllDialog"
import { ReadyRun } from "./ReadyRun"

const PlaceWindow = lazy(() => import("../scene-prep/PlaceWindow"))
const Battlemap = lazy(() => import("../../battlemaps/BattlemapWindow"))

const LOOKS: Record<ReadyState, { Icon: LucideIcon; tone: string }> = {
    failed: { Icon: AlertTriangle, tone: "border-red-400/40 text-red-300" },
    adjust: { Icon: RefreshCw, tone: "border-amber-400/40 text-amber-200" },
    blocked: { Icon: Lock, tone: "border-amber-400/40 text-amber-200" },
    missing: { Icon: CircleDashed, tone: "border-white/20 text-white/70" },
    review: { Icon: Eye, tone: "border-sky-400/40 text-sky-200" },
    running: { Icon: Loader2, tone: "border-primary/50 text-white" },
    ready: { Icon: Check, tone: "border-emerald-400/40 text-emerald-300" },
}

/** As listas próprias da one-shot (DND-174): só os lugares ou só os encontros. */
const LISTS: Partial<Record<ReadyKind, { title: string; empty: string }>> = {
    place: { title: "Lugares", empty: "Os lugares saem das cenas do roteiro. Prepare ou escreva o roteiro primeiro." },
    encounter: { title: "Encontros", empty: "Os encontros saem do roteiro. Prepare ou escreva o roteiro primeiro." },
}

/** O que falta para jogar esta sessão, num lugar só (DND-138). A mesa só abre quando o mestre pede. `tabbed`: a aba já é o caminho de volta. */
export function ReadyPage({ campaign, navigation, sessionId, kind, tabbed }: { campaign: Campaign; navigation: PreparationNavigation; sessionId: string; kind?: ReadyKind; tabbed?: boolean }) {
    const query = useCampaignReady(campaign.id, sessionId)
    const gone = query.isError && lostAccess(query.error)
    return (
        <section aria-label={(kind && LISTS[kind]?.title) ?? "Conferência da sessão"} data-testid="ready-page" className="space-y-4">
            {!tabbed && (
                <Button size="sm" variant="ghost" onClick={() => navigation.go({ ready: false })}>
                    <ArrowLeft aria-hidden /> Voltar ao roteiro
                </Button>
            )}
            {gone ? (
                <EmptyState card size="sm" title="Sessão não encontrada" description="Ela pode ter saído do plano ou sido unida a outra." />
            ) : query.data ? (
                <Ready campaign={campaign} navigation={navigation} dto={query.data} kind={kind} refreshing={query.isFetching} stale={query.isError} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível abrir a conferência." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <PreparationLoading label="Conferindo a sessão">
                    <Skeleton className="h-14 rounded-2xl bg-white/[0.07]" />
                    <Skeleton className="h-64 rounded-2xl bg-white/[0.07]" />
                </PreparationLoading>
            )}
        </section>
    )
}

function Ready({ campaign, navigation, dto, kind: only, refreshing, stale }: { campaign: Campaign; navigation: PreparationNavigation; dto: ReadyDto; kind?: ReadyKind; refreshing: boolean; stale: boolean }) {
    const actions = useReadyActions(campaign.id, dto.sessionId)
    const router = useRouter()
    const [filter, setFilter] = useState<"all" | "pending">("all")
    const [preparing, prepare] = useState<ReadyItemDto | "all" | null>(null)
    const [opening, setOpening] = useState(false)
    const [editor, edit] = useState<{ type: "place"; id: string } | { type: "map"; draft: string; scene: string | undefined } | null>(null)
    const editable = dto.canEdit && !dto.lived
    const all = only ? dto.items.filter((item) => item.kind === only) : dto.items
    const list = only ? LISTS[only] : undefined
    const pending = pendingOf(all)
    const attention = pending.filter((item) => isAttention(item.state))
    const running = dto.run?.state === "running"
    const items = filter === "all" ? all.filter((item) => !item.out) : pending
    const outside = all.filter((item) => item.out)
    const titles = new Map(dto.scenes.map((scene, i) => [scene.id, `Cena ${i + 1}`]))
    const openTable = () => {
        setOpening(false)
        if (navigation.windowed && requestOpenShield({ campaignId: campaign.id, sessionId: dto.sessionId })) return
        rememberShield(campaign.me.userId, campaign.id, dto.sessionId)
        router.push(campaignRoutes.table(campaign.id))
    }
    const open = (item: ReadyItemDto) => {
        if (item.kind === "script" || (item.kind === "document" && !item.target)) navigation.go({ ready: false, part: null })
        else if (item.kind === "cast") navigation.go({ cast: true })
        else if (item.kind === "encounter") navigation.go({ encounter: item.target })
        else if (item.kind === "document") navigation.go({ area: "mundo", record: item.target })
        else if (item.target) edit({ type: "place", id: item.target })
    }
    const row = (item: ReadyItemDto) => (
        <ReadyRow
            key={item.key}
            item={item}
            scenes={item.sceneIds.flatMap((id) => titles.get(id) ?? [])}
            editable={editable}
            running={running}
            actions={actions}
            onOpen={() => open(item)}
            onMap={item.draft ? () => edit({ type: "map", draft: item.draft!, scene: item.target ?? undefined }) : null}
            onPrepare={() => prepare(item)}
        />
    )
    return (
        <>
            <PreparationToolbar
                icon={ClipboardCheck}
                title={`${list?.title ?? "Conferência"}: ${dto.title}`}
                refreshing={refreshing && !running}
                filters={
                    <ul aria-label="Situação dos recursos" className="flex flex-wrap gap-1.5">
                        {countStates(all).map(({ state, count }) => (
                            <li key={state} className={cn("rounded-full border px-2 py-0.5 text-xs", LOOKS[state].tone)}>
                                {READY_STATE_LABELS[state]}: {count}
                            </li>
                        ))}
                    </ul>
                }
                actions={
                    !only && (
                        <>
                            {editable && (
                                <Button size="sm" disabled={actions.busy || running} onClick={() => prepare("all")}>
                                    <Sparkles aria-hidden /> Preparar tudo para jogar
                                </Button>
                            )}
                            {campaign.status === "active" && campaign.kind !== "adventure" && (
                                <Button size="sm" variant="outline" onClick={() => setOpening(true)}>
                                    <DoorOpen aria-hidden /> Abrir a mesa
                                </Button>
                            )}
                        </>
                    )
                }
            />
            {stale && <p className="text-xs text-amber-200">Sem atualização do servidor. O que está na tela pode ser antigo.</p>}
            {dto.lived && <p className="text-sm text-white/70">Esta sessão já foi jogada ou está em andamento: a conferência fica para consulta.</p>}
            {dto.run && !only && <ReadyRun run={dto.run} editable={dto.canEdit} actions={actions} />}
            {list && !all.length && <EmptyState card icon={ClipboardCheck} title="Nada por aqui ainda" description={list.empty} action={{ label: "Abrir o roteiro", onClick: () => navigation.go({ part: null }) }} />}
            {all.length > 0 && pending.length > 0 && <OptionTabs aria-label="Mostrar" className="max-w-sm" value={filter} options={[{ value: "all", label: "Tudo" }, { value: "pending", label: `Só o que falta (${pending.length})` }]} onChange={setFilter} />}
            {!pending.length && all.length > 0 && <p className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{list ? "Tudo pronto aqui." : "Tudo pronto para jogar."}</p>}
            {READY_KINDS.map((kind) => {
                const rows = items.filter((item) => item.kind === kind)
                if (!rows.length) return null
                return (
                    <section key={kind} aria-label={READY_KIND_LABELS[kind]} className="space-y-2">
                        {!only && <h4 className="text-xs font-semibold text-white/60">{READY_KIND_LABELS[kind]}</h4>}
                        <ul className="space-y-2">
                            {rows.map(row)}
                        </ul>
                    </section>
                )
            })}
            {outside.length > 0 && (
                <details data-testid="ready-outside" className="rounded-xl border border-white/10 p-3">
                    <summary className="cursor-pointer text-sm text-white/70">
                        Fora do caminho {ROUTE_LABELS[dto.route ?? "planned"]} ({outside.length})
                    </summary>
                    <p className="my-2 text-xs text-white/60">Só aparece em cenas que este caminho não usa. Não conta como pendência nem entra em “Preparar tudo para jogar”.</p>
                    <ul className="space-y-2">{outside.map(row)}</ul>
                </details>
            )}
            {preparing && <PrepareAllDialog dto={dto} item={preparing === "all" ? null : preparing} actions={actions} onClose={() => prepare(null)} />}
            <ConfirmDialog
                open={opening}
                onOpenChange={setOpening}
                title={attention.length ? "Abrir a mesa com pendências?" : "Abrir a mesa?"}
                description={`${attention.length ? `Ainda há ${plural(attention.length, ["item", "itens"])} por resolver. ` : ""}A mesa abre com o Escudo nesta sessão. O mapa da mesa não muda, nenhum documento é revelado e a partida só começa quando você pedir.`}
                items={attention.map((item) => `${item.name}: ${READY_STATE_LABELS[item.state].toLowerCase()}`)}
                confirmLabel="Abrir a mesa"
                onConfirm={openTable}
            />
            {editor && (
                <Suspense fallback={<OpeningStatus label={editor.type === "place" ? "Abrindo o lugar" : "Abrindo o mapa"} />}>
                    {editor.type === "place" ? <PlaceWindow campaign={campaign} sessionId={dto.sessionId} sceneId={editor.id} close={() => edit(null)} /> : <Battlemap campaign={campaign} draft={editor.draft} sceneId={editor.scene} close={() => edit(null)} />}
                </Suspense>
            )}
        </>
    )
}

function ReadyRow({ item, scenes, editable, running, actions, onOpen, onMap, onPrepare }: { item: ReadyItemDto; scenes: string[]; editable: boolean; running: boolean; actions: ReadyActions; onOpen: () => void; onMap: (() => void) | null; onPrepare: () => void }) {
    const { Icon, tone } = LOOKS[item.state]
    return (
        <li data-testid="ready-item" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <div className="min-w-0 flex-1 basis-56 space-y-1">
                <p className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium text-white">{item.name}</span>
                    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs", tone)}>
                        <Icon className={cn("size-3", item.state === "running" && "animate-spin motion-reduce:animate-none")} aria-hidden /> {READY_STATE_LABELS[item.state]}
                    </span>
                    {scenes.length > 0 && <span className="text-xs text-white/50">{scenes.join(", ")}</span>}
                </p>
                {item.detail && <p className="break-words text-xs text-white/70">{item.detail}</p>}
            </div>
            <div className="flex flex-wrap gap-1.5">
                {editable && item.canCheck && (
                    <Button size="sm" variant="outline" disabled={actions.busy} aria-label={`${item.state === "adjust" ? "Continua valendo" : "Conferido"}: ${item.name}`} onClick={() => void actions.check({ key: item.key, stamp: item.stamp })}>
                        <Check aria-hidden /> {item.state === "adjust" ? "Continua valendo" : "Conferido"}
                    </Button>
                )}
                {editable && item.canPrepare && (
                    <Button size="sm" variant="outline" disabled={actions.busy || running} aria-label={`${item.state === "failed" ? "Tentar de novo" : "Preparar"}: ${item.name}`} onClick={onPrepare}>
                        <Sparkles aria-hidden /> {item.state === "failed" ? "Tentar de novo" : "Preparar"}
                    </Button>
                )}
                {onMap && (
                    <Button size="sm" variant="outline" aria-label={`Abrir o mapa de ${item.name}`} onClick={onMap}>
                        <MapIcon aria-hidden /> Abrir o mapa
                    </Button>
                )}
                <Button size="sm" variant="ghost" aria-label={`Abrir ${item.name}`} onClick={onOpen}>
                    <ExternalLink aria-hidden /> Abrir
                </Button>
            </div>
        </li>
    )
}
