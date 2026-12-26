"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import { Check, CheckCheck, RefreshCw, Sparkles } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { EmptyState } from "@/components/ui/empty-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useCampaignStructure, useStructureActions } from "../../../hooks/useCampaignStructure"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { formatPlace } from "../../../materials/references"
import type { StructureDto, StructureRunDto } from "../../../structure/dto"
import type { SourceRef, StructureContent } from "../../../structure/types"
import { proposalMentions, REVIEW_SECTIONS, sectionOf, titleOf } from "../../../structure/view"
import type { Campaign } from "../../../types"
import { STRUCTURE_SECTIONS, type StructureSection } from "../../../world/links"
import { costText, plural } from "../materials/materials-ui"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { useWidth, WIDE } from "../timeline/useWidth"
import { useUnsavedGuard } from "../useUnsavedGuard"
import { ProposalPanel } from "./ProposalPanel"
import { CastTab, DecisionsTab, RouteTab, StoryTab, useDecisions } from "./ProposalReview"
import { StageCosts, StructureProgress, StructureStopped } from "./StructureProgress"
import { StructureSetup } from "./StructureSetup"
import { StructureSkeleton } from "./StructureSkeletons"
import { StructureScopeProvider, useStructure, type ProposalDraft, type StructureScope } from "./structure-context"
import { ApproveDialog } from "./StructureDialogs"

/** Estruturar (DND-128): a IA propõe a campanha a partir dos materiais e da ideia; o mestre revisa e aprova. */
export function StructureView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const query = useCampaignStructure(campaign.id, active)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    return (
        <div className="pt-4">
            {data ? (
                <Structure campaign={campaign} navigation={navigation} data={data} refreshing={query.isFetching} stale={query.isError} onRetry={() => void query.refetch()} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível carregar a estruturação." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <StructureSkeleton />
            )}
        </div>
    )
}

function Structure({ campaign, navigation, data, refreshing, stale, onRetry }: { campaign: Campaign; navigation: PreparationNavigation; data: StructureDto; refreshing: boolean; stale: boolean; onRetry: () => void }) {
    const { go } = navigation
    const { run } = data
    const editable = data.canEdit && campaign.status === "active"
    const running = run?.state === "running"
    const actions = useStructureActions(campaign.id, run?.revision ?? 0)
    const [configuring, setConfiguring] = useState(false)
    const [setupDirty, setSetupDirty] = useState(false)
    const [drafts, setDrafts] = useState<ReadonlyMap<string, ProposalDraft>>(new Map())
    const [approving, setApproving] = useState<readonly string[] | null>(null)
    const [finishing, setFinishing] = useState(false)
    const setup = editable && !running && (!run || configuring)
    const [leaving, setLeaving] = useUnsavedGuard(drafts.size > 0 || (setup && setupDirty))

    const items = useMemo(() => new Map(data.items.map((item) => [item.id, item])), [data.items])
    const mentions = useMemo(() => proposalMentions(data), [data])
    const known = useMemo(() => new Map(mentions.map((entry) => [entry.id, entry])), [mentions])
    const [focused, setFocused] = useState<string | null>(null)
    const open = useCallback(
        (id: string | null) => {
            const item = id && items.get(id)
            setFocused(id)
            go(item ? { proposal: id, section: sectionOf(item.kind) } : { proposal: null })
        },
        [go, items],
    )
    const openSource = useCallback((ref: SourceRef) => go({ area: "materiais", material: ref.materialId, version: ref.version, place: formatPlace(ref), term: "", prep: null, tab: null, script: null, fromProposal: true }), [go])
    const setDraft = useCallback(
        (id: string, draft: ProposalDraft | null) =>
            setDrafts((before) => {
                const map = new Map(before)
                if (draft) map.set(id, draft)
                else map.delete(id)
                return map
            }),
        [],
    )
    const scope: StructureScope | null = run && { campaignId: campaign.id, dto: data, run, editable, running, items, mentions, known, actions, open, openSource, approve: setApproving, drafts, setDraft }
    const pending = data.items.filter((item) => item.status === "pending")
    const orphans = [...drafts].filter(([id]) => items.get(id)?.status !== "pending")
    return (
        <div className="space-y-4">
            {run && (
                <PreparationToolbar
                    icon={Sparkles}
                    title="Proposta da campanha"
                    refreshing={refreshing && !running}
                    filters={<RunSummary run={run} />}
                    actions={
                        editable && (
                            <>
                                {!configuring && (
                                    <Button size="sm" variant="outline" disabled={running} onClick={() => setConfiguring(true)}>
                                        <RefreshCw aria-hidden /> Atualizar
                                    </Button>
                                )}
                                {data.items.some((item) => item.status === "approved") && !run.reviewedAt && (
                                    <Button size="sm" variant="outline" disabled={running || actions.busy} onClick={() => setFinishing(true)}>
                                        <CheckCheck aria-hidden /> Concluir revisão
                                    </Button>
                                )}
                                {pending.length > 0 && (
                                    <Button size="sm" disabled={running || actions.busy} onClick={() => setApproving(pending.map((item) => item.id))}>
                                        <Check aria-hidden /> Aprovar tudo ({pending.length})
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
                    Campanha arquivada: a proposta está disponível só para consulta.
                </p>
            )}
            {run && running && <StructureProgress run={run} title={run.redoing ? (items.get(run.redoing) ? titleOf(items.get(run.redoing)!) : null) : null} editable={editable} actions={actions} />}
            {run && (run.state === "failed" || run.state === "canceled") && !configuring && <StructureStopped run={run} available={data.ai.available} editable={editable} actions={actions} />}
            {run && run.outdated > 0 && !running && !configuring && editable && (
                <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-3 text-sm text-white">
                    <span className="min-w-0 flex-1 basis-56">{plural(run.outdated, ["material mudou", "materiais mudaram"])} desde a última leitura. Atualizar relê só o que mudou.</span>
                    <Button size="sm" onClick={() => setConfiguring(true)}>
                        Atualizar
                    </Button>
                </div>
            )}
            {setup ? (
                <StructureSetup campaignId={campaign.id} format={campaign.format} level={campaign.defaults?.level} data={data} actions={actions} onMaterials={() => go({ area: "materiais", material: null, version: null, place: null })} onClose={run ? () => setConfiguring(false) : undefined} onDirty={setSetupDirty} />
            ) : (
                !run && <EmptyState card size="sm" icon={Sparkles} title="Nenhuma proposta." description="A campanha foi arquivada sem uma estruturação." />
            )}
            {orphans.map(([id, draft]) => (
                <div key={id} role="alert" className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <p>
                        “{draft.form.title ?? (JSON.parse(draft.base) as StructureContent).title}” foi decidido ou saiu da proposta enquanto você escrevia. {draft.form.text ? "Copie o seu texto antes de descartar." : "O que você mudou não foi salvo."}
                    </p>
                    {draft.form.text && <Textarea readOnly rows={4} aria-label="Seu texto não salvo" value={draft.form.text} />}
                    <Button size="sm" variant="ghost" onClick={() => setDraft(id, null)}>
                        Descartar
                    </Button>
                </div>
            ))}
            {scope && data.items.length > 0 && (
                <StructureScopeProvider value={scope}>
                    <Review campaign={campaign} navigation={navigation} focused={focused} onUpdate={() => setConfiguring(true)} />
                    {approving && <ApproveDialog ids={approving} onClose={() => setApproving(null)} />}
                </StructureScopeProvider>
            )}
            <ConfirmDialog
                open={finishing}
                onOpenChange={(next) => !next && setFinishing(false)}
                title="Concluir a revisão?"
                description={`O plano de agora fica guardado como plano original, se ainda não houver um.${pending.length ? ` ${plural(pending.length, ["item continua", "itens continuam"])} para revisar, e você pode aprovar depois.` : ""}`}
                confirmLabel="Concluir"
                pending={actions.busy}
                onConfirm={() => void actions.finish().then(() => setFinishing(false))}
            />
            <ConfirmDialog
                open={leaving !== null}
                onOpenChange={(next) => !next && setLeaving(null)}
                title="Descartar alterações não salvas?"
                description="Há textos da estruturação que ainda não foram salvos. Se fechar agora, eles serão perdidos."
                confirmLabel="Descartar e fechar"
                variant="destructive"
                onConfirm={() => {
                    setDrafts(new Map())
                    setSetupDirty(false)
                    setLeaving(null)
                    leaving?.()
                }}
            />
        </div>
    )
}

function RunSummary({ run: { reviewedAt, cost, round }, run }: { run: StructureRunDto }) {
    const spent = cost.calls > 0 && [`Gasto na campanha: ${costText(cost.usd)}`, round.calls > 0 && `última rodada: ${costText(round.usd)}`].filter(Boolean).join(" · ")
    if (!reviewedAt && !spent) return null
    return (
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-white/60">
            {reviewedAt && <span>Revisão concluída</span>}
            {spent && round.calls > 0 ? (
                <details>
                    <summary className="cursor-pointer rounded outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">{spent}</summary>
                    <div className="pt-1">
                        <StageCosts run={run} />
                    </div>
                </details>
            ) : (
                spent && <span>{spent}</span>
            )}
        </div>
    )
}

function Review({ campaign, navigation: { location, go }, focused, onUpdate }: { campaign: Campaign; navigation: PreparationNavigation; focused: string | null; onUpdate: () => void }) {
    const { items, open } = useStructure()
    const decisions = useDecisions()
    const [width, ref] = useWidth()
    const root = useRef<HTMLDivElement>(null)
    const wide = width >= WIDE
    const item = location.proposal ? items.get(location.proposal) : undefined
    const section: StructureSection = location.section ?? (item ? sectionOf(item.kind) : "historia")
    const selected = item?.id ?? null
    // A proposta só tem mapa e lista: `visao=linha` é da linha do tempo.
    const view = location.view === "linha" ? null : location.view
    /** Aberto pelo painel de duração: a linha dele é que recebe o foco de volta. */
    const budget = useRef<string | null>(null)
    const close = () => {
        const from = selected
        open(null)
        // Quem fechou pelo teclado volta para o item de onde veio.
        requestAnimationFrame(() => {
            const row = (budget.current === from ? root.current?.querySelector<HTMLElement>(`[data-budget-row="${from}"]`) : null) ?? root.current?.querySelector<HTMLElement>(`[data-proposal="${from}"], [data-plan-row="${from}"]`) ?? root.current?.querySelector<HTMLElement>("[role=application]")
            row?.focus({ preventScroll: true })
            row?.scrollIntoView({ block: "nearest" })
        })
    }
    return (
        <div ref={ref}>
            <div ref={root} className="space-y-4" data-testid="structure-review">
                <OptionTabs
                    aria-label="Partes da proposta"
                    className="flex-wrap sm:flex-nowrap"
                    value={section}
                    options={STRUCTURE_SECTIONS.map((value) => ({ value, label: value === "decisoes" && decisions.count ? `${REVIEW_SECTIONS[value]} (${decisions.count})` : REVIEW_SECTIONS[value] }))}
                    onChange={(value) => go({ section: value, proposal: null })}
                />
                <div className={cn("grid items-start gap-3", wide && item && "grid-cols-[minmax(0,1fr)_24rem]")}>
                    <div className="min-w-0" hidden={!wide && Boolean(item)} onClickCapture={({ target }) => (budget.current = (target as Element).closest("[data-budget-row]")?.getAttribute("data-budget-row") ?? null)}>
                        {section === "historia" && <StoryTab selected={selected} />}
                        {section === "linha" && <RouteTab campaign={campaign} mode={view ?? (wide ? "mapa" : "lista")} onMode={(view) => go({ view })} selected={selected} onUpdate={onUpdate} />}
                        {section === "elenco" && <CastTab selected={selected} />}
                        {section === "decisoes" && <DecisionsTab onUpdate={onUpdate} />}
                    </div>
                    {item && <ProposalPanel key={item.id} item={item} focus={focused === item.id} onClose={close} className={wide ? "sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] max-h-[80dvh]" : ""} />}
                </div>
            </div>
        </div>
    )
}
