"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import { Check, History, RefreshCw, Undo2 } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { isOpen } from "../../../history/constants"
import type { HistoryDto, HistoryItemDto, HistoryRunDto } from "../../../history/dto"
import { effective, type HistorySource } from "../../../history/types"
import { asks, HISTORY_SECTION_LABELS, historySection } from "../../../history/view"
import { useCampaignHistory, useHistoryActions } from "../../../hooks/useCampaignHistory"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { formatPlace } from "../../../materials/references"
import type { Campaign } from "../../../types"
import { HISTORY_SECTIONS, type HistorySection } from "../../../world/links"
import { costText, plural } from "../materials/materials-ui"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { ProposalTextProvider, type ProposalTextScope } from "../structure/structure-context"
import { useWidth, WIDE } from "../timeline/useWidth"
import { useUnsavedGuard } from "../useUnsavedGuard"
import { HistoryScopeProvider, useHistory, type HistoryItemDraft, type HistoryScope } from "./history-context"
import { ApproveDialog, ImportsDialog, WithdrawDialog } from "./HistoryDialogs"
import { HistoryPanel } from "./HistoryPanel"
import { HistoryProgress, HistoryStopped, StageCosts } from "./HistoryProgress"
import { DecisionsTab, gapsText, PointTab, readyIds, SessionsTab, WhoTab } from "./HistoryReview"
import { HistorySetup } from "./HistorySetup"
import { HistorySkeleton } from "./HistorySkeletons"

/** Histórico (DND-145): a IA monta o que já aconteceu a partir do que o mestre tem; ele revisa e aprova por trecho. */
export function HistoryView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const query = useCampaignHistory(campaign.id, active)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    return (
        <div className="pt-4">
            {data ? (
                <Rebuild campaign={campaign} navigation={navigation} data={data} refreshing={query.isFetching} stale={query.isError} onRetry={() => void query.refetch()} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível carregar o histórico." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <HistorySkeleton />
            )}
        </div>
    )
}

type Withdrawing = { item: HistoryItemDto } | { batch: string }

function Rebuild({ campaign, navigation, data, refreshing, stale, onRetry }: { campaign: Campaign; navigation: PreparationNavigation; data: HistoryDto; refreshing: boolean; stale: boolean; onRetry: () => void }) {
    const { go } = navigation
    const { run } = data
    const writable = data.canEdit && campaign.status === "active"
    const running = run?.state === "running"
    const editable = writable && !running
    const actions = useHistoryActions(campaign.id, run?.revision ?? 0)
    const [choosing, setChoosing] = useState(false)
    const [drafts, setDrafts] = useState<ReadonlyMap<string, HistoryItemDraft>>(new Map())
    const [approving, setApproving] = useState<{ ids: readonly string[]; batch: boolean } | null>(null)
    const [withdrawing, setWithdrawing] = useState<Withdrawing | null>(null)
    const [listing, setListing] = useState(false)
    const [focused, setFocused] = useState<string | null>(null)
    const [leaving, setLeaving] = useUnsavedGuard(drafts.size > 0)

    const items = useMemo(() => new Map(data.items.map((item) => [item.id, item])), [data.items])
    const open = useCallback(
        (id: string | null) => {
            const item = id && items.get(id)
            setFocused(id)
            go(item ? { proposal: id, history: historySection(item.kind) } : { proposal: null })
        },
        [go, items],
    )
    const openRecord = useCallback((entryId: string) => go({ area: "mundo", record: entryId }), [go])
    const openSource = useCallback(
        (source: HistorySource) => {
            if (source.kind === "material") go({ area: "materiais", material: source.materialId, version: source.version, place: formatPlace(source), term: "", prep: null, tab: null, script: null, fromProposal: false, fromHistory: true })
            else if (source.kind === "entry") openRecord(source.id)
        },
        [go, openRecord],
    )
    const setDraft = useCallback(
        (id: string, draft: HistoryItemDraft | null) =>
            setDrafts((before) => {
                const map = new Map(before)
                if (draft) map.set(id, draft)
                else map.delete(id)
                return map
            }),
        [],
    )
    // A escolha de registros é a mesma da estruturação, que lê o contexto dos textos dela.
    const text = useMemo<ProposalTextScope>(() => ({ campaignId: campaign.id, items: new Map(), mentions: [], known: new Map(), sources: { titles: {}, labels: {} }, open: () => {}, openSource: () => {} }), [campaign.id])
    const scope: HistoryScope | null = run && { campaignId: campaign.id, dto: data, run, editable, items, actions, windowed: navigation.windowed, open, openSource, openRecord, approve: (ids, batch) => setApproving({ ids, batch }), withdraw: setWithdrawing, drafts, setDraft }
    const ready = useMemo(() => readyIds(data.items), [data.items])
    const orphans = [...drafts].filter(([id]) => !items.has(id) || !isOpen(items.get(id)!.status))
    const setup = editable && (!run || choosing)
    return (
        <div className="space-y-4">
            {run && (
                <PreparationToolbar
                    icon={History}
                    title="O que já aconteceu"
                    refreshing={refreshing && !running}
                    filters={<Spent run={run} />}
                    actions={
                        writable && (
                            <>
                                {data.items.some((item) => item.applied) && (
                                    <Button size="sm" variant="ghost" onClick={() => setListing(true)}>
                                        <Undo2 aria-hidden /> Importações
                                    </Button>
                                )}
                                {!choosing && (
                                    <Button size="sm" variant="outline" disabled={running} onClick={() => setChoosing(true)}>
                                        <RefreshCw aria-hidden /> Atualizar
                                    </Button>
                                )}
                                {ready.length > 0 && (
                                    <Button size="sm" disabled={running || actions.busy} onClick={() => setApproving({ ids: ready, batch: true })}>
                                        <Check aria-hidden /> Aprovar o que está claro ({ready.length})
                                    </Button>
                                )}
                            </>
                        )
                    }
                />
            )}
            {stale && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                    <span className="mr-auto">Não foi possível atualizar. O que está na tela pode estar desatualizado.</span>
                    <Button size="sm" variant="ghost" onClick={onRetry} disabled={refreshing}>
                        Tentar de novo
                    </Button>
                </div>
            )}
            {campaign.status !== "active" && run && (
                <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/70">
                    Campanha arquivada: o histórico está disponível só para consulta.
                </p>
            )}
            {run && running && <HistoryProgress run={run} editable={writable} actions={actions} />}
            {run && (run.state === "failed" || run.state === "canceled") && !choosing && <HistoryStopped run={run} available={data.ai.available} editable={editable} actions={actions} />}
            {run && run.outdated > 0 && editable && !choosing && (
                <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-3 text-sm text-white">
                    <span className="min-w-0 flex-1 basis-56">{plural(run.outdated, ["material mudou", "materiais mudaram"])} desde a última leitura. Atualizar relê só o que mudou.</span>
                    <Button size="sm" onClick={() => setChoosing(true)}>
                        Atualizar
                    </Button>
                </div>
            )}
            {run && !running && (run.gaps.length > 0 || run.missing > 0 || run.trimmed > 0) && (
                <div role="status" className="space-y-1 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                    <p className="font-medium">A leitura ficou com lacunas</p>
                    {run.gaps.length > 0 && <p>Partes que a IA não conseguiu ler: {gapsText(run.gaps)}.</p>}
                    {run.missing > 0 && <p>{plural(run.missing, ["fonte não estava disponível", "fontes não estavam disponíveis"])}.</p>}
                    {run.trimmed > 0 && <p>{plural(run.trimmed, ["trecho ficou de fora", "trechos ficaram de fora"])} por falta de espaço. Escolha menos fontes para cobrir tudo.</p>}
                </div>
            )}
            {setup ? (
                <HistorySetup campaignId={campaign.id} data={data} actions={actions} onMaterials={() => go({ area: "materiais", material: null, version: null, place: null })} onClose={run ? () => setChoosing(false) : undefined} />
            ) : (
                !run && <EmptyState card size="sm" icon={History} title="Nenhum histórico." description="A campanha foi arquivada sem uma reconstrução." />
            )}
            {orphans.map(([id, draft]) => {
                const item = items.get(id)
                return (
                    <div key={id} role="alert" className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                        <p>
                            “{draft.form.title ?? (item ? effective(item).title : "Um item")}” foi decidido ou saiu da proposta enquanto você escrevia. {draft.form.text ? "Copie o seu texto antes de descartar." : "O que você mudou não foi salvo."}
                        </p>
                        {draft.form.text && <Textarea readOnly rows={4} aria-label="Seu texto não salvo" value={draft.form.text} />}
                        <Button size="sm" variant="ghost" onClick={() => setDraft(id, null)}>
                            Descartar
                        </Button>
                    </div>
                )
            })}
            {scope && data.items.length > 0 && (
                <HistoryScopeProvider value={scope}>
                    <ProposalTextProvider value={text}>
                        <Review navigation={navigation} focused={focused} />
                        {approving && <ApproveDialog ids={approving.ids} batch={approving.batch} onClose={() => setApproving(null)} />}
                        {listing && <ImportsDialog onClose={() => setListing(false)} />}
                        {withdrawing && <WithdrawDialog what={withdrawing} onClose={() => setWithdrawing(null)} />}
                    </ProposalTextProvider>
                </HistoryScopeProvider>
            )}
            <ConfirmDialog
                open={leaving !== null}
                onOpenChange={(next) => !next && setLeaving(null)}
                title="Descartar alterações não salvas?"
                description="Há textos do histórico que ainda não foram salvos. Se fechar agora, eles serão perdidos."
                confirmLabel="Descartar e fechar"
                variant="destructive"
                onConfirm={() => {
                    setDrafts(new Map())
                    setLeaving(null)
                    leaving?.()
                }}
            />
        </div>
    )
}

function Spent({ run }: { run: HistoryRunDto }) {
    const { cost, round } = run
    if (!cost.calls) return null
    return (
        <details className="text-xs text-white/60">
            <summary className="cursor-pointer rounded outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">Gasto na campanha: {costText(cost.usd)}</summary>
            <div className="space-y-1 pt-1">
                {round.calls > 0 && <p>Última rodada: {costText(round.usd)}</p>}
                <StageCosts run={run} />
            </div>
        </details>
    )
}

function Review({ navigation: { location, go }, focused }: { navigation: PreparationNavigation; focused: string | null }) {
    const { dto, items, open } = useHistory()
    const [width, ref] = useWidth()
    const root = useRef<HTMLDivElement>(null)
    const wide = width >= WIDE
    const waiting = dto.items.filter(asks).length
    const item = location.proposal ? items.get(location.proposal) : undefined
    const section: HistorySection = location.history ?? (item ? historySection(item.kind) : waiting ? "decisoes" : "sessoes")
    const selected = item?.id ?? null
    const close = () => {
        open(null)
        // Quem fechou pelo teclado volta para o item de onde veio.
        requestAnimationFrame(() => {
            const row = root.current?.querySelector<HTMLElement>(`[data-history="${selected}"]`)
            row?.focus({ preventScroll: true })
            row?.scrollIntoView({ block: "nearest" })
        })
    }
    return (
        <div ref={ref}>
            <div ref={root} className="space-y-4" data-testid="history-review">
                <OptionTabs aria-label="Partes do histórico" className="flex-wrap sm:flex-nowrap" value={section} options={HISTORY_SECTIONS.map((value) => ({ value, label: value === "decisoes" && waiting ? `${HISTORY_SECTION_LABELS[value]} (${waiting})` : HISTORY_SECTION_LABELS[value] }))} onChange={(value) => go({ history: value, proposal: null })} />
                <div className={cn("grid items-start gap-3", wide && item && "grid-cols-[minmax(0,1fr)_24rem]")}>
                    <div className="min-w-0" hidden={!wide && Boolean(item)}>
                        {section === "decisoes" && <DecisionsTab selected={selected} />}
                        {section === "sessoes" && <SessionsTab selected={selected} />}
                        {section === "quem" && <WhoTab selected={selected} />}
                        {section === "ponto" && <PointTab selected={selected} />}
                    </div>
                    {item && <HistoryPanel key={item.id} item={item} focus={focused === item.id} onClose={close} className={wide ? "sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] max-h-[80dvh]" : ""} />}
                </div>
            </div>
        </div>
    )
}
