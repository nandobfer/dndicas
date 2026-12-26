"use client"

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, ClipboardCheck, History, MapPinned, PanelRight, Plus, RefreshCw, Route, Shield, Sparkles, Timer, Users } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { usePlaceActions, usePlaces } from "../../../hooks/useCampaignScenePrep"
import { useSessionPrep, type SessionPrepActions } from "../../../hooks/useCampaignSessionPrep"
import { useSceneShown } from "../../../hooks/usePreparationTelemetry"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { formatPlace } from "../../../materials/references"
import { requestOpenShield } from "../../../play/open-shield"
import { SESSION_BLOCKS, START_BLOCKS } from "../../../session-prep/constants"
import type { PrepBlockDto, SessionPrepDto, SessionPrepsDto } from "../../../session-prep/dto"
import { sameContent } from "../../../session-prep/merge"
import { prepContentSchema, type PrepContent } from "../../../session-prep/schema"
import { timeText } from "../../../session-prep/timing"
import { isBlank } from "../../../session-prep/types"
import { prepNotice, sessionEnds } from "../../../session-prep/view"
import type { RouteKey } from "../../../session-routes/constants"
import type { SourceRef } from "../../../structure/types"
import type { Campaign } from "../../../types"
import { OpeningStatus } from "../../maps/CampaignMaps"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { ProposalTextProvider, type ProposalTextScope } from "../structure/structure-context"
import { PlacesDialog } from "../scene-prep/PlacesDialog"
import { useWidth, WIDE } from "../timeline/useWidth"
import { BlockList } from "./BlockList"
import { LostDrafts } from "./LostDrafts"
import { PreparedMark, PrepRun } from "./PrepRun"
import { SceneSection } from "./SceneSection"
import { ScriptDialogs } from "./script-dialogs"
import { ScriptProvider, type ScriptDialog, type ScriptDraft, type ScriptScope, type SetDraft } from "./script-context"
import { ScriptSide } from "./ScriptSide"
import { SceneBones, ScriptSkeleton } from "./SessionsSkeleton"
import { SortableItem, SortableList } from "./sortable"

const PlaceWindow = lazy(() => import("../scene-prep/PlaceWindow"))

/** Com esta largura cabem as cenas, o roteiro e o apoio lado a lado. */
const FULL = 1180
const STARTS = SESSION_BLOCKS.filter((kind) => START_BLOCKS.has(kind))
const ENDS = SESSION_BLOCKS.filter((kind) => !START_BLOCKS.has(kind))
const NO_ITEMS: ProposalTextScope["items"] = new Map()

export interface ScriptPageProps {
    campaign: Campaign
    navigation: PreparationNavigation
    sessionId: string
    list: SessionPrepsDto
    actions: SessionPrepActions
    drafts: ReadonlyMap<string, ScriptDraft>
    setDraft: SetDraft
    /** Um rascunho foi salvo; o que mudou nele enquanto isso continua por salvar. */
    onSaved: (id: string, sent: ScriptDraft, saved: PrepContent) => void
    onPrepare: (before?: SessionPrepDto["config"]) => void
    /** O caminho em que ficou a cena aberta na comparação; nulo, sem cena aberta ou se ela saiu do roteiro. */
    comparedIn: (scenes: SessionPrepDto["scenes"]) => RouteKey | null
    /** Na central da one-shot (DND-174) a aba e o seletor de sessão fazem o papel da lista. */
    tabbed?: boolean
    /** Com um capítulo só, o nome dele não aparece. */
    unnamed?: boolean
}

/** O roteiro de uma sessão (DND-130): a página que o mestre lê, muda e usa para conduzir. */
export function ScriptPage(props: ScriptPageProps) {
    const { campaign, navigation, sessionId } = props
    const query = useSessionPrep(campaign.id, sessionId)
    const back = useRef<HTMLButtonElement>(null)
    useEffect(() => back.current?.focus({ preventScroll: true }), [])
    const gone = query.isError && lostAccess(query.error)
    useSceneShown(query.data && !gone && navigation.location.area === "sessoes" ? sessionId : null)
    return (
        <section aria-label="Roteiro da sessão" data-testid="script-page" className="space-y-4">
            {!props.tabbed && (
                <Button ref={back} size="sm" variant="ghost" onClick={() => navigation.go({ script: null, cast: false, ready: false, routes: null, encounter: null })}>
                    <ArrowLeft aria-hidden /> Todas as sessões
                </Button>
            )}
            {query.data && !gone ? (
                <Script {...props} dto={query.data} refreshing={query.isFetching} stale={query.isError} onRetry={() => void query.refetch()} />
            ) : gone ? (
                <EmptyState card size="sm" title="Sessão não encontrada" description="Ela pode ter saído do plano ou sido unida a outra." />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível abrir o roteiro." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <ScriptSkeleton />
            )}
        </section>
    )
}

function Script({ campaign, navigation, list, actions, drafts, setDraft, onSaved, onPrepare, unnamed, comparedIn, dto, refreshing, stale, onRetry }: ScriptPageProps & { dto: SessionPrepDto; refreshing: boolean; stale: boolean; onRetry: () => void }) {
    const { go } = navigation
    const { session, run, scenes, blocks, timing } = dto
    const running = run?.state === "running"
    const editable = dto.canEdit && campaign.status === "active" && !session.happened
    const preparable = editable && !session.lived
    const available = preparable && !running && list.ai.available && !actions.busy
    const [width, measure] = useWidth()
    const root = useRef<HTMLDivElement>(null)
    const [dialog, ask] = useState<ScriptDialog | null>(null)
    const [place, openPlace] = useState<string | null>(null)
    const [batching, setBatching] = useState(false)
    const lots = usePlaces(campaign.id, session.id)
    const placeActions = usePlaceActions(campaign.id)
    const places = useMemo(() => new Map((lots.data?.places ?? []).map((row) => [row.id, row])), [lots.data])
    const [aside, setAside] = useState(false)
    const [sending, setSending] = useState<string | null>(null)
    const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())
    const fail = useCallback(
        (id: string, text: string | null) =>
            setErrors((before) => {
                if (!text && !before.has(id)) return before
                const map = new Map(before)
                if (text) map.set(id, text)
                else map.delete(id)
                return map
            }),
        [],
    )
    const show = useCallback((id: string) => {
        setAside(false)
        // Espera a janela fechar e o que acabou de ser criado aparecer.
        requestAnimationFrame(() => {
            const target = root.current?.querySelector<HTMLElement>(`[id="script-${id}"]`)
            target?.focus({ preventScroll: true })
            target?.scrollIntoView({ block: "start" })
        })
    }, [])
    const save = async (id: string, over?: PrepBlockDto) => {
        const draft = drafts.get(id)
        if (!draft || sending) return
        const parsed = prepContentSchema.safeParse(draft.content)
        if (!parsed.success) return fail(id, "Preencha ou remova as linhas vazias.")
        if (isBlank(parsed.data)) return fail(id, "Escreva algo ou descarte o trecho.")
        fail(id, null)
        setSending(id)
        const block = blocks.find((row) => row.id === id)
        // Vale a revisão que ele via ao começar. A atual só serve se o texto salvo é o mesmo (mudou só a trava, por exemplo) ou se ele decidiu trocá-lo.
        const seen = over?.revision ?? (block && draft.base && sameContent(block.content, draft.base) ? block.revision : (draft.revision ?? 1))
        const result = await (draft.base && block ? actions.block(session.id, { id, revision: seen }, { type: "edit", content: parsed.data }) : actions.addBlock(session.id, { id, sceneId: draft.sceneId, index: null, content: parsed.data }))
        setSending(null)
        if (result === "saved") onSaved(id, draft, parsed.data)
    }
    const scope: ScriptScope = {
        campaignId: campaign.id,
        dto,
        editable,
        available,
        running,
        actions,
        drafts,
        setDraft: (id, draft) => {
            fail(id, null)
            setDraft(id, draft)
        },
        sending,
        save: (id, over) => void save(id, over),
        errors,
        ask,
        places,
        openPlace,
        openEncounter: (encounter) => go({ encounter }),
        show,
    }
    const openSource = useCallback((ref: SourceRef) => go({ area: "materiais", material: ref.materialId, version: ref.version, place: formatPlace(ref), term: "", prep: null, tab: null, fromProposal: true }), [go])
    const text = useMemo<ProposalTextScope>(() => ({ campaignId: campaign.id, items: NO_ITEMS, mentions: dto.entries, known: new Map(dto.entries.map((entry) => [entry.id, entry])), sources: dto.sources, open: () => undefined, openSource }), [campaign.id, dto.entries, dto.sources, openSource])
    const { start, end } = sessionEnds(blocks)
    const open = new Set(scenes.flatMap((scene) => (scene.played ? [] : [scene.id])))
    const lost = [...drafts].filter(([id, draft]) => {
        if (draft.sessionId !== session.id) return false
        const block = blocks.find((row) => row.id === id)
        const sceneId = block ? block.sceneId : draft.sceneId
        return !editable || (draft.base !== null && !block) || (sceneId !== null && !open.has(sceneId))
    })
    const names = new Map(list.sessions.map((row) => [row.id, row.title]))
    const written = blocks.length > 0
    const first = running && !written
    const wide = width >= WIDE
    const full = width >= FULL
    const index = (
        <SceneIndex
            dto={dto}
            editable={editable}
            wide={wide}
            onShow={show}
            onMove={(id, to) => actions.scene(session.id, dto.planRevision, { type: "move", id, index: to })}
            onAdd={() => ask({ type: "scene", id: null })}
        />
    )
    return (
        <ScriptProvider value={scope}>
            <ProposalTextProvider value={text}>
                <div ref={measure} className="space-y-4">
                    <PreparationToolbar
                        icon={Sparkles}
                        title={session.title}
                        refreshing={refreshing && !running}
                        filters={
                            <>
                                {prepNotice(run) === "ready" && <PreparedMark />}
                                {timing.required + timing.optional > 0 && <span className="text-xs text-white/60">{timeText(timing.required + timing.optional)}</span>}
                            </>
                        }
                        actions={
                            <>
                                <Button size="sm" variant="outline" onClick={() => go({ ready: true })}>
                                    <ClipboardCheck aria-hidden /> Conferência
                                </Button>
                                {scenes.length > 0 && (
                                    <Button size="sm" variant="outline" onClick={() => go({ routes: comparedIn(scenes) ?? dto.route?.key ?? "planned" })}>
                                        <Timer aria-hidden /> Caminhos
                                    </Button>
                                )}
                                <Button size="sm" variant="outline" onClick={() => go({ cast: true })}>
                                    <Users aria-hidden /> Elenco da mesa
                                </Button>
                                {!full && (
                                    <Button size="sm" variant="ghost" onClick={() => setAside(true)}>
                                        <PanelRight aria-hidden /> Apoio
                                    </Button>
                                )}
                                <Button size="sm" variant="ghost" onClick={() => ask({ type: "versions", blockId: null })}>
                                    <History aria-hidden /> Versões
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => go({ area: "linha-do-tempo", item: session.id, prep: null, tab: null })}>
                                    <Route aria-hidden /> Ver no plano
                                </Button>
                                {scenes.length > 0 && lots.data && (
                                    <Button size="sm" variant="ghost" onClick={() => setBatching(true)}>
                                        <MapPinned aria-hidden /> Lugares
                                    </Button>
                                )}
                                {scenes.length > 0 && lots.isError && !lots.data && (
                                    <Button size="sm" variant="ghost" className="text-amber-200" disabled={lots.isFetching} onClick={() => void lots.refetch()}>
                                        <RefreshCw aria-hidden /> Lugares não carregaram. Tentar de novo
                                    </Button>
                                )}
                                {navigation.windowed && (
                                    <Button size="sm" variant="outline" onClick={() => requestOpenShield({ campaignId: campaign.id, sessionId: session.id })}>
                                        <Shield aria-hidden /> Abrir no Escudo
                                    </Button>
                                )}
                                {preparable && (
                                    <Button size="sm" variant={written ? "outline" : "default"} disabled={running || actions.busy} onClick={() => onPrepare(run && !run.manual ? dto.config : undefined)}>
                                        {written ? <RefreshCw aria-hidden /> : <Sparkles aria-hidden />} {written ? "Preparar de novo" : "Preparar com IA"}
                                    </Button>
                                )}
                            </>
                        }
                    />
                    <div className="space-y-1 text-sm text-white/70">
                        {!unnamed && <p className="text-xs text-white/50">{session.chapter.title}</p>}
                        {session.summary && <p className="whitespace-pre-line break-words">{session.summary}</p>}
                        {session.lived && <p className="text-xs text-emerald-200">{session.happened ? "Esta sessão já aconteceu: o roteiro fica para consulta." : "Esta sessão está acontecendo: a IA não muda mais o roteiro, mas você pode."}</p>}
                    </div>
                    {stale && (
                        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                            <span className="mr-auto">Não foi possível atualizar. O que está na tela pode ser antigo.</span>
                            <Button size="sm" variant="ghost" onClick={onRetry} disabled={refreshing}>
                                Tentar de novo
                            </Button>
                        </div>
                    )}
                    {run && prepNotice(run) && (prepNotice(run) !== "ready" || run.alone.length > 0) && (
                        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                            <PrepRun run={run} title={session.title} nameOf={(id) => names.get(id)} editable={editable} available={list.ai.available} actions={actions} />
                        </div>
                    )}
                    <LostDrafts drafts={lost} onDiscard={(id) => setDraft(id, null)} />
                    <div ref={root} className={cn("grid items-start gap-4", full ? "grid-cols-[13rem_minmax(0,1fr)_18rem]" : wide && "grid-cols-[13rem_minmax(0,1fr)]")}>
                        {index}
                        <div className="min-w-0 space-y-4">
                            {first ? (
                                <SceneBones scenes={Math.max(scenes.length, run.progress.stage === "scene" ? run.progress.total : 0, 3)} />
                            ) : (
                                <>
                                    <SessionPart title="Começo" text="Recapitulação, de onde o grupo parte e a abertura.">
                                        <BlockList sceneId={null} blocks={start} kinds={STARTS} label="Começo da sessão" />
                                    </SessionPart>
                                    {scenes.map((scene, i) => (
                                        <SceneSection key={scene.id} scene={scene} index={i} />
                                    ))}
                                    {!scenes.length && (
                                        <EmptyState card size="sm" title="Nenhuma cena ainda" description={preparable ? "Peça à IA para montar a sessão ou crie a primeira cena você mesmo." : "Esta sessão não tem cenas."} action={editable ? { label: "Criar cena", variant: "outline", onClick: () => ask({ type: "scene", id: null }) } : undefined} />
                                    )}
                                    <SessionPart title="Fim" text={!dto.place ? "Encerramentos, ganchos, oportunidades e notas da sessão inteira." : dto.place.last ? "Os desfechos da aventura: vitória, sucesso parcial e derrota. Um gancho para depois é opcional." : "Onde a história pausa e o que puxa o grupo para a próxima sessão."}>
                                        <BlockList sceneId={null} blocks={end} kinds={ENDS} label="Fim da sessão" />
                                    </SessionPart>
                                </>
                            )}
                        </div>
                        {full && (
                            <aside aria-label="Apoio do roteiro" className="sticky top-2 max-h-[85dvh] overflow-y-auto">
                                <ScriptSide />
                            </aside>
                        )}
                    </div>
                </div>
                {aside && !full && (
                    <GlassModal open onOpenChange={setAside}>
                        <GlassModalContent size="md" aria-describedby={undefined}>
                            <GlassModalHeader>
                                <GlassModalTitle>Apoio do roteiro</GlassModalTitle>
                            </GlassModalHeader>
                            <div className="mt-4">
                                <ScriptSide />
                            </div>
                        </GlassModalContent>
                    </GlassModal>
                )}
                {batching && lots.data && (
                    <PlacesDialog
                        sessionId={session.id}
                        dto={lots.data}
                        editable={editable}
                        actions={placeActions}
                        onClose={() => setBatching(false)}
                        onOpen={(id) => {
                            setBatching(false)
                            openPlace(id)
                        }}
                    />
                )}
                {place && (
                    <Suspense fallback={<OpeningStatus label="Abrindo o lugar" />}>
                        <PlaceWindow key={place} campaign={campaign} sessionId={session.id} sceneId={place} close={() => openPlace(null)} />
                    </Suspense>
                )}
                {dialog && <ScriptDialogs dialog={dialog} onClose={() => ask(null)} />}
            </ProposalTextProvider>
        </ScriptProvider>
    )
}

function SessionPart({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
    return (
        <section aria-label={title} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <header>
                <h4 className="text-base font-semibold text-white">{title}</h4>
                <p className="text-xs text-white/60">{text}</p>
            </header>
            {children}
        </section>
    )
}

/** As cenas em ordem. Arrastar aqui muda a mesma ordem da linha do tempo. */
function SceneIndex({ dto: { scenes, blocks }, editable, wide, onShow, onMove, onAdd }: { dto: SessionPrepDto; editable: boolean; wide: boolean; onShow: (id: string) => void; onMove: (id: string, index: number) => Promise<unknown>; onAdd: () => void }) {
    const minutes = new Map(blocks.flatMap(({ sceneId, content }) => (sceneId && content.kind === "pace" && content.minutes ? [[sceneId, content.minutes] as const] : [])))
    return (
        <nav aria-label="Cenas da sessão" className={cn("min-w-0 rounded-2xl border border-white/10 bg-zinc-950 p-2", wide && "sticky top-2 max-h-[85dvh] overflow-y-auto")}>
            <SortableList items={scenes} titleOf={(scene) => scene.title} label="Cenas" className="space-y-1" onMove={onMove}>
                {(scene, i) => (
                    <SortableItem key={scene.id} id={scene.id} title={scene.title} disabled={!editable || scene.played || scenes.length < 2}>
                        {(handle) => (
                            <div className="flex items-center">
                                {handle}
                                <button type="button" onClick={() => onShow(scene.id)} className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1 text-left text-sm text-white/80 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-11">
                                    <span className="text-white/50">{i + 1}.</span>
                                    <span className="line-clamp-2 min-w-0 flex-1 break-words">{scene.title}</span>
                                    {minutes.has(scene.id) && <span className="shrink-0 text-[11px] text-white/50">{timeText(minutes.get(scene.id)!)}</span>}
                                </button>
                            </div>
                        )}
                    </SortableItem>
                )}
            </SortableList>
            {editable && (
                <Button size="sm" variant="ghost" className="mt-1 w-full justify-start" onClick={onAdd}>
                    <Plus aria-hidden /> Nova cena
                </Button>
            )}
        </nav>
    )
}
