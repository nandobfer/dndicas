"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import { ArrowLeft, Check, RefreshCw, Sparkles } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { ChapterDto, ChaptersDto } from "../../../chapters/dto"
import type { PartContent } from "../../../chapters/types"
import { CHAPTER_TAB_LABELS, partTitle, tabOf, waiting, type PartDraft } from "../../../chapters/view"
import { useCampaignChapter, type ChapterActions } from "../../../hooks/useCampaignChapters"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { formatPlace } from "../../../materials/references"
import type { SourceRef } from "../../../structure/types"
import type { Campaign } from "../../../types"
import { CHAPTER_TABS, type ChapterTab } from "../../../world/links"
import { plural } from "../materials/materials-ui"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { useTimeline } from "../timeline/timeline-context"
import { useWidth, WIDE } from "../timeline/useWidth"
import { ChapterScopeProvider, useChapter, type ChapterScope } from "./chapter-context"
import { ChapterCosts, ChapterRun } from "./ChapterRuns"
import { partName } from "./part-fields"
import { PartPanel } from "./PartPanel"
import { CastTab, ImpactsTab, SessionsTab, SituationsTab } from "./ReviewTabs"

export interface ChapterReviewProps {
    campaign: Campaign
    navigation: PreparationNavigation
    chapterId: string
    chapters: ChaptersDto
    actions: ChapterActions
    drafts: ReadonlyMap<string, PartDraft>
    setDraft: (id: string, draft: PartDraft | null) => void
    /** Volta à linha do tempo, num item dela. */
    onLeave: (item: string) => void
    onApplied: () => void
    onPrepare: (before: ChapterDto["config"]) => void
}

/** A proposta de um capítulo, no lugar da linha do tempo: nada entra no plano até o mestre aplicar (DND-129). */
export function ChapterReview(props: ChapterReviewProps) {
    const { campaign, chapterId, onLeave } = props
    const query = useCampaignChapter(campaign.id, chapterId)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    const back = (
        <Button size="sm" variant="ghost" onClick={() => onLeave(chapterId)}>
            <ArrowLeft aria-hidden /> Linha do tempo
        </Button>
    )
    return (
        <section aria-label="Preparação do capítulo" className="space-y-4" data-testid="chapter-review">
            <div>{back}</div>
            {data ? (
                <Review {...props} dto={data} refreshing={query.isFetching} stale={query.isError} onRetry={() => void query.refetch()} />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível abrir a preparação." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <ReviewSkeleton />
            )}
        </section>
    )
}

/** A forma dos cartões que vêm: abas e situações. */
export function ReviewSkeleton() {
    return (
        <div role="status" aria-label="Carregando a preparação" className="space-y-4">
            <Skeleton className="h-10 max-w-xl rounded-xl bg-white/[0.07]" />
            {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="space-y-3 rounded-2xl border border-white/10 p-4">
                    <Skeleton className="h-5 w-1/3 bg-white/[0.07]" />
                    <Skeleton className="h-4 w-full bg-white/[0.05]" />
                    <Skeleton className="h-4 w-4/5 bg-white/[0.05]" />
                    <Skeleton className="h-16 rounded-xl bg-white/[0.05]" />
                </div>
            ))}
        </div>
    )
}

function Review({ campaign, navigation, chapterId, chapters, actions, drafts, setDraft, onLeave, onApplied, onPrepare, dto, refreshing, stale, onRetry }: ChapterReviewProps & { dto: ChapterDto; refreshing: boolean; stale: boolean; onRetry: () => void }) {
    const { go, location } = navigation
    const { run } = dto
    const running = run.state === "running"
    const editable = dto.canEdit && campaign.status === "active"
    const [applying, setApplying] = useState(false)
    const [focused, setFocused] = useState<string | null>(null)
    const parts = useMemo(() => new Map(dto.parts.map((part) => [part.id, part])), [dto.parts])
    const open = useCallback(
        (id: string | null) => {
            setFocused(id)
            go({ proposal: id })
        },
        [go],
    )
    const openSource = useCallback((ref: SourceRef) => go({ area: "materiais", material: ref.materialId, version: ref.version, place: formatPlace(ref), term: "", fromProposal: true }), [go])
    const scope: ChapterScope = {
        campaignId: campaign.id,
        dto,
        editable,
        running,
        busy: actions.busy,
        parts,
        command: (command) => actions.command(chapterId, run.revision, command),
        redo: (id, guidance) => actions.redo(chapterId, run.revision, id, guidance),
        open,
        showItem: onLeave,
        drafts,
        setDraft,
    }
    const redoing = run.redoing ? (parts.get(run.redoing) ? partTitle(parts.get(run.redoing)!) : "uma parte") : null
    const orphans = [...drafts].filter(([id, draft]) => draft.chapterId === chapterId && parts.get(id)?.status !== "pending")
    const changes = dto.preview.changes.length
    const applied = Boolean(run.appliedAt) && !changes
    const tab: ChapterTab = location.tab ?? (parts.get(location.proposal ?? "") ? tabOf(parts.get(location.proposal!)!) : "situacoes")
    return (
        <ChapterScopeProvider value={scope} openSource={openSource}>
            <PreparationToolbar
                icon={Sparkles}
                title={dto.title}
                refreshing={refreshing && !running}
                filters={<ChapterCosts run={run} />}
                actions={
                    editable && (
                        <>
                            <Button size="sm" variant="outline" disabled={running || actions.busy} onClick={() => onPrepare(dto.config)}>
                                <RefreshCw aria-hidden /> Preparar de novo
                            </Button>
                            {applied ? (
                                <span className="flex items-center gap-1.5 text-xs text-emerald-200">
                                    <Check className="size-4" aria-hidden /> Aplicado ao plano
                                </span>
                            ) : (
                                dto.parts.length > 0 && (
                                    <Button size="sm" disabled={running || actions.busy || !changes} onClick={() => setApplying(true)}>
                                        <Check aria-hidden /> Aplicar ao capítulo
                                    </Button>
                                )
                            )}
                        </>
                    )
                }
            />
            {stale && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                    <span className="mr-auto">Não foi possível atualizar. O que está na tela pode estar desatualizado.</span>
                    <Button size="sm" variant="ghost" onClick={onRetry} disabled={refreshing}>
                        Tentar de novo
                    </Button>
                </div>
            )}
            {campaign.status !== "active" && (
                <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/70">
                    Campanha arquivada: a preparação está disponível só para consulta.
                </p>
            )}
            {(run.state !== "ready" || run.alone.length > 0) && (
                <div className={cn("rounded-2xl border p-3 empty:hidden", running ? "border-primary/40 bg-primary/10" : "border-amber-400/25 bg-amber-500/10")}>
                    <ChapterRun run={run} title={dto.title} redoing={redoing} editable={editable} available={chapters.ai.available} actions={actions} />
                </div>
            )}
            {orphans.map(([id, draft]) => {
                const text = draft.form.text ?? draft.form.ways?.map((way) => way.text).join("\n\n")
                return (
                    <div key={id} role="alert" className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                        <p>
                            “{draft.form.title || (parts.get(id) ? partTitle(parts.get(id)!) : draft.base ? (JSON.parse(draft.base) as PartContent).title || "Um trecho" : "Um trecho")}” foi decidido ou saiu da proposta enquanto você escrevia. {text ? "Copie o seu texto antes de descartar." : "O que você mudou não foi salvo."}
                        </p>
                        {text && <Textarea readOnly rows={4} aria-label="Seu texto não salvo" value={text} />}
                        <Button size="sm" variant="ghost" onClick={() => setDraft(id, null)}>
                            Descartar
                        </Button>
                    </div>
                )
            })}
            {dto.parts.length > 0 ? <Tabs tab={tab} navigation={navigation} recent={chapters.recent} planned={chapters.planned} focused={focused} onPrepare={() => onPrepare(dto.config)} /> : running && <ReviewSkeleton />}
            {applying && (
                <ApplyDialog
                    pending={actions.busy}
                    onClose={() => setApplying(false)}
                    onSessions={() => {
                        setApplying(false)
                        go({ tab: "sessoes", proposal: null })
                    }}
                    onConfirm={async () => {
                        const result = await actions.apply(chapterId, run.revision, dto.planRevision, dto.preview.changes)
                        // Num conflito a proposta é relida e a lista na tela já é a nova: ele confere e confirma de novo.
                        if (result !== "saved") return
                        setApplying(false)
                        onApplied()
                    }}
                />
            )}
        </ChapterScopeProvider>
    )
}

function Tabs({ tab, navigation: { location, go }, recent, planned, focused, onPrepare }: Pick<ChaptersDto, "recent" | "planned"> & { onPrepare: () => void; tab: ChapterTab; navigation: PreparationNavigation; focused: string | null }) {
    const { dto, parts, open } = useChapter()
    const [width, ref] = useWidth()
    const root = useRef<HTMLDivElement>(null)
    const wide = width >= WIDE
    const part = parts.get(location.proposal ?? "")
    const count = (value: ChapterTab) => (value === "impactos" ? dto.impacts.length : value === "sessoes" ? 0 : waiting(dto.parts, value))
    const close = () => {
        const from = part?.id
        open(null)
        // Quem fechou pelo teclado volta para o cartão de onde veio.
        requestAnimationFrame(() => {
            const row = root.current?.querySelector<HTMLElement>(`[data-part="${from}"], [data-budget-row="${from}"]`)
            row?.focus({ preventScroll: true })
            row?.scrollIntoView({ block: "nearest" })
        })
    }
    return (
        <div ref={ref}>
            <div ref={root} className="space-y-4">
                <OptionTabs aria-label="Partes da preparação" className="flex-wrap sm:flex-nowrap" value={tab} options={CHAPTER_TABS.map((value) => ({ value, label: count(value) ? `${CHAPTER_TAB_LABELS[value]} (${count(value)})` : CHAPTER_TAB_LABELS[value] }))} onChange={(value) => go({ tab: value, proposal: null })} />
                <div className={cn("grid items-start gap-3", wide && part && "grid-cols-[minmax(0,1fr)_24rem]")}>
                    <div className="min-w-0" hidden={!wide && Boolean(part)}>
                        {tab === "situacoes" && <SituationsTab selected={part?.id ?? null} />}
                        {tab === "elenco" && <CastTab selected={part?.id ?? null} />}
                        {tab === "sessoes" && <SessionsTab recent={recent} planned={planned} onPrepare={onPrepare} />}
                        {tab === "impactos" && <ImpactsTab />}
                    </div>
                    {part && <PartPanel key={part.id} part={part} focus={focused === part.id} onClose={close} className={wide ? "sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] max-h-[80dvh]" : ""} />}
                </div>
            </div>
        </div>
    )
}

function Names({ title, names }: { title: string; names: readonly string[] }) {
    if (!names.length) return null
    return (
        <section aria-label={title} className="space-y-1 rounded-lg border border-white/10 p-2">
            <h4 className="text-xs font-semibold text-white/80">
                {title} ({names.length})
            </h4>
            <ul className="max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-white/75">
                {names.map((name, i) => (
                    <li key={i}>{name}</li>
                ))}
            </ul>
        </section>
    )
}

/** Mostra tudo o que muda antes de mudar. A lista confirmada vai junto: se o servidor chegar a outra, nada é gravado. */
function ApplyDialog({ pending, onConfirm, onSessions, onClose }: { pending: boolean; onConfirm: () => Promise<void>; onSessions: () => void; onClose: () => void }) {
    const { dto, parts, drafts, open } = useChapter()
    const { tree } = useTimeline()
    const { changes, blocked, tied, scripted } = dto.preview
    const sessions = new Map((dto.options.find((option) => option.id === dto.chosen)?.sessions ?? []).map((session) => [session.id, session.title]))
    const of = (...actions: string[]) => changes.flatMap((change) => (actions.includes(change.slice(0, change.indexOf(":"))) ? [change.slice(change.indexOf(":") + 1)] : []))
    const name = (id: string) => (parts.has(id) ? partName(parts.get(id)!) : (tree.byId.get(id)?.title ?? "Item removido"))
    const unsaved = dto.parts.filter((part) => part.status === "pending" && drafts.has(part.id))
    if (blocked.length)
        return (
            <ConfirmDialog
                open
                onOpenChange={(next) => !next && onClose()}
                title="Falta uma escolha sua"
                description="Já existe na campanha alguém com o mesmo nome. Diga a quem cada ficha se refere, ou recuse a ficha."
                confirmLabel="Escolher agora"
                onConfirm={() => {
                    onClose()
                    open(blocked[0]!)
                }}
            >
                <Names title="Esperam a sua escolha" names={blocked.map(name)} />
            </ConfirmDialog>
        )
    if (tied.length)
        return (
            <ConfirmDialog
                open
                onOpenChange={(next) => !next && onClose()}
                title="Esta divisão mexeria em outro capítulo"
                description="Uma sessão que sairia do plano está ligada a algo de fora deste capítulo. Escolha uma divisão que a mantenha ou mude a ligação na linha do tempo."
                confirmLabel="Ver as sessões"
                onConfirm={onSessions}
            >
                <Names title="Ligações" names={tied.map((row) => `“${row.session}” com “${row.by}”`)} />
            </ConfirmDialog>
        )
    if (scripted.length)
        return (
            <ConfirmDialog
                open
                onOpenChange={(next) => !next && onClose()}
                title="Esta divisão tiraria um roteiro do plano"
                description="Uma sessão que sairia do plano já tem roteiro. Escolha uma divisão que a mantenha ou una as sessões na linha do tempo, que junta os roteiros."
                confirmLabel="Ver as sessões"
                onConfirm={onSessions}
            >
                <Names title="Com roteiro" names={scripted} />
            </ConfirmDialog>
        )
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => !next && !pending && onClose()}
            title={`Aplicar a “${dto.title}”?`}
            description="Tudo entra visível só para você, e só este capítulo muda. O plano de agora fica guardado nas versões."
            confirmLabel="Aplicar"
            pending={pending}
            onConfirm={() => void onConfirm()}
        >
            <div className="space-y-2">
                <Names title="Fichas novas no Mundo" names={of("sheet").map(name)} />
                <Names title="Registros que já existem e passam a ser citados" names={of("use").map(name)} />
                <Names title="Trechos e marcos do capítulo" names={of("add").map(name)} />
                <Names title="Troca pelo texto novo" names={of("update").map(name)} />
                <Names title="Sessões" names={of("session").map((id) => sessions.get(id) ?? name(id))} />
                <Names title="Sessões que se juntam às vizinhas" names={of("join").map(name)} />
                {dto.impacts.some((impact) => impact.prepared) && <p className="text-xs text-white/65">{plural(dto.impacts.filter((impact) => impact.prepared).length, ["capítulo já aprofundado pode", "capítulos já aprofundados podem"])} precisar de revisão. Nada muda neles agora.</p>}
                {unsaved.length > 0 && (
                    <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                        Há texto que você não salvou em {unsaved.map(partName).join(", ")}. Entra a última versão salva.
                    </p>
                )}
            </div>
        </ConfirmDialog>
    )
}
