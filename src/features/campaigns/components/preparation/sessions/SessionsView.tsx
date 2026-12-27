"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ClipboardList, Sparkles } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { apiErrorMessage } from "@/lib/api"
import { useAuth } from "@/core/hooks/useAuth"
import { useRouteDrafts } from "../../../hooks/useRouteDrafts"
import { useSessionPrepActions, useSessionPreps, type SessionPrepActions } from "../../../hooks/useCampaignSessionPrep"
import { useCampaignOneShot } from "../../../hooks/useCampaignOneShot"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { looksOneShot, showsChapter } from "../../../oneshot/rules"
import { PREP_LIMITS } from "../../../session-prep/constants"
import type { PrepSessionDto, SessionPrepDto, SessionPrepsDto } from "../../../session-prep/dto"
import { sameContent } from "../../../session-prep/merge"
import type { PrepContent } from "../../../session-prep/schema"
import { timeText, timingWarning } from "../../../session-prep/timing"
import { prepNotice } from "../../../session-prep/view"
import { ROUTE_LABELS, type RouteKey } from "../../../session-routes/constants"
import type { Campaign } from "../../../types"
import { plural } from "../materials/materials-ui"
import { PreparationState } from "../PreparationState"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { useUnsavedGuard } from "../useUnsavedGuard"
import { CastPage } from "../cast/CastPage"
import { EncounterPage } from "../encounters/EncounterPage"
import { currentSession, SessionPicker } from "../oneshot/SessionPicker"
import { ReadyPage } from "../ready/ReadyPage"
import { RoutesPage } from "../routes/RoutesPage"
import { LostDrafts } from "./LostDrafts"
import { PreparedMark, PrepRun } from "./PrepRun"
import type { ScriptDraft, SetDraft } from "./script-context"
import { ScriptPage } from "./ScriptPage"
import { SessionSetup } from "./SessionSetup"
import { SessionsSkeleton } from "./SessionsSkeleton"

/** A área Sessões (DND-130): o que já tem roteiro, o que falta preparar e o roteiro aberto. */
export function SessionsView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const query = useSessionPreps(campaign.id, active)
    const actions = useSessionPrepActions(campaign.id)
    const [drafts, setDrafts] = useState<ReadonlyMap<string, ScriptDraft>>(new Map())
    const [setup, setSetup] = useState<{ ids: readonly string[]; before?: SessionPrepDto["config"] } | null>(null)
    const [picking, setPicking] = useState<ReadonlySet<string> | null>(null)
    /** A cena aberta na comparação de cada sessão: voltar ao roteiro não a perde. */
    const [compared, setCompared] = useState<ReadonlyMap<string, string | null>>(new Map())
    /** O último caminho em que essa cena esteve à vista: a nova só existe no Estendido, e reabrir em outro a esconderia. */
    const comparedIn = useRef(new Map<string, { key: RouteKey; extra: boolean }>())
    const routeOfCompared = (session: string, scenes: SessionPrepDto["scenes"]) => {
        const scene = compared.get(session)
        const at = comparedIn.current.get(session)
        return scene && at && (at.extra || scenes.some(({ id }) => id === scene)) ? at.key : null
    }
    const texts = useRouteDrafts(useAuth().userId ?? "", campaign.id)
    const [leaving, setLeaving] = useUnsavedGuard(drafts.size + texts.drafts.size > 0)
    const setDraft = useCallback<SetDraft>(
        (id, next) =>
            setDrafts((before) => {
                const now = before.get(id)
                if (typeof next === "function" && !now) return before
                const draft = typeof next === "function" ? next(now!) : next
                const map = new Map(before)
                if (draft) map.set(id, draft)
                else map.delete(id)
                return map
            }),
        [],
    )
    const onSaved = useCallback(
        (id: string, sent: ScriptDraft, saved: PrepContent) =>
            setDrafts((before) => {
                const now = before.get(id)
                if (!now) return before
                const map = new Map(before)
                // O que ele escreveu enquanto salvava continua por salvar, agora sobre o que foi salvo.
                if (sameContent(now.content, sent.content)) map.delete(id)
                else map.set(id, { ...now, base: saved })
                return map
            }),
        [],
    )
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    const editable = Boolean(data?.canEdit) && campaign.status === "active"
    const { location, go } = navigation
    const oneShot = looksOneShot(campaign)
    const shot = useCampaignOneShot(campaign.id, active && oneShot).data
    // Na one-shot, as abas são partes de uma sessão: sem uma escolhida, vale a primeira por jogar.
    const script = oneShot && data ? currentSession(data.sessions, location.script) : location.script
    const { part } = location
    useEffect(() => {
        if (active && script && script !== location.script && !query.isFetching) go({ script, part, encounter: null }, { replace: true })
    }, [active, script, location.script, part, query.isFetching, go])
    const chapters = showsChapter(shot?.chapters ?? new Set(data?.sessions.map((session) => session.chapter.id)).size)
    const homeless = data ? [...drafts].filter(([, draft]) => !data.sessions.some((session) => session.id === draft.sessionId)) : []
    return (
        <div className="space-y-4 pt-4">
            <PreparationState
                status={data ? "ready" : query.isError ? "error" : "loading"}
                loading={<SessionsSkeleton />}
                error={{ title: "Não foi possível carregar as sessões.", description: apiErrorMessage(query.error, "Verifique a conexão e tente de novo."), onRetry: () => void query.refetch(), retrying: query.isFetching }}
            >
                {data && (
                    <div className="space-y-4">
                        <LostDrafts drafts={homeless} onDiscard={(id) => setDraft(id, null)} />
                        {oneShot && script && !location.encounter && <SessionPicker sessions={data.sessions} value={script} chapters={chapters} navigation={navigation} />}
                        {oneShot && !script ? (
                            campaign.kind === "adventure" ? (
                                <NoSessions navigation={navigation} />
                            ) : (
                                <EmptyState card icon={ClipboardList} title="Nenhuma sessão ainda" description="A one-shot ganha sessões depois que você aprova a história e a divisão dela." action={{ label: "Ir para Preparar one-shot", onClick: () => go({ area: "visao-geral" }) }} />
                            )
                        ) : script && location.encounter ? (
                            <EncounterPage key={location.encounter} campaign={campaign} navigation={navigation} sessionId={script} blockId={location.encounter} />
                        ) : script && location.cast ? (
                            <CastPage key={script} campaign={campaign} navigation={navigation} sessionId={script} title={data.sessions.find((session) => session.id === script)?.title ?? null} tabbed={oneShot} />
                        ) : script && oneShot && part ? (
                            <ReadyPage key={`${script}-${part}`} campaign={campaign} navigation={navigation} sessionId={script} kind={part === "lugares" ? "place" : "encounter"} tabbed />
                        ) : script && location.ready ? (
                            <ReadyPage key={script} campaign={campaign} navigation={navigation} sessionId={script} tabbed={oneShot} />
                        ) : script && location.routes ? (
                            <RoutesPage key={script} campaign={campaign} navigation={navigation} sessionId={script} current={location.routes} texts={texts} selected={compared.get(script) ?? null} onSelect={(scene) => setCompared((before) => new Map(before).set(script, scene))} onShown={(key, extra) => void comparedIn.current.set(script, { key, extra })} />
                        ) : script ? (
                            <ScriptPage key={script} campaign={campaign} navigation={navigation} sessionId={script} list={data} actions={actions} drafts={drafts} setDraft={setDraft} onSaved={onSaved} onPrepare={(before) => setSetup({ ids: [script], before })} tabbed={oneShot} unnamed={oneShot && !chapters} comparedIn={(scenes) => routeOfCompared(script, scenes)} />
                        ) : (
                            <SessionList data={data} editable={editable} refreshing={query.isFetching} actions={actions} picking={picking} setPicking={setPicking} navigation={navigation} unsaved={new Set([...drafts.values(), ...texts.drafts.values()].map((draft) => draft.sessionId))} onPrepare={(ids) => setSetup({ ids })} />
                        )}
                        {setup && (
                            <SessionSetup
                                campaignId={campaign.id}
                                ids={setup.ids}
                                before={setup.before}
                                data={data}
                                actions={actions}
                                onClose={() => setSetup(null)}
                                onStarted={(ids) => {
                                    setSetup(null)
                                    setPicking(null)
                                    if (ids.length === 1) navigation.go({ script: ids[0]! })
                                }}
                            />
                        )}
                    </div>
                )}
            </PreparationState>
            <ConfirmDialog
                open={leaving !== null}
                onOpenChange={(open) => !open && setLeaving(null)}
                title="Sair sem salvar?"
                description="Há textos do roteiro que ainda não foram salvos."
                items={[...drafts.values(), ...texts.drafts.values()].map((draft) => draft.title)}
                confirmLabel="Sair sem salvar"
                variant="destructive"
                onConfirm={() => {
                    const close = leaving
                    setLeaving(null)
                    setDrafts(new Map())
                    texts.clear()
                    close?.()
                }}
            />
        </div>
    )
}

function NoSessions({ navigation }: { navigation: PreparationNavigation }) {
    return (
        <EmptyState
            card
            icon={ClipboardList}
            title="Nenhuma sessão no plano"
            description="O roteiro é de uma sessão. Crie uma na linha do tempo ou prepare um capítulo para dividi-lo em sessões."
            action={{ label: "Ir para a linha do tempo", onClick: () => navigation.go({ area: "linha-do-tempo" }) }}
        />
    )
}

interface ListProps {
    data: SessionPrepsDto
    editable: boolean
    refreshing: boolean
    actions: SessionPrepActions
    picking: ReadonlySet<string> | null
    setPicking: (picking: ReadonlySet<string> | null) => void
    navigation: PreparationNavigation
    unsaved: ReadonlySet<string>
    onPrepare: (ids: readonly string[]) => void
}

const canPick = (session: PrepSessionDto) => !session.lived && session.run?.state !== "running"

function SessionList({ data, editable, refreshing, actions, picking, setPicking, navigation, unsaved, onPrepare }: ListProps) {
    const { sessions } = data
    if (!sessions.length) return <NoSessions navigation={navigation} />
    const names = new Map(sessions.map((session) => [session.id, session.title]))
    // Quem deixou de poder ser preparada desde a escolha não vai junto.
    const picked = sessions.filter((session) => picking?.has(session.id) && canPick(session)).map((session) => session.id)
    const pick = (id: string) => setPicking(new Set(picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id]))
    const ahead = sessions.filter((session) => !session.lived)
    const lived = sessions.filter((session) => session.lived)
    const chapters = [...new Map(ahead.map((session) => [session.chapter.id, session.chapter])).values()]
    const card = (session: PrepSessionDto) => (
        <SessionCard
            key={session.id}
            session={session}
            editable={editable}
            available={data.ai.available}
            actions={actions}
            unsaved={unsaved.has(session.id)}
            nameOf={(id) => names.get(id)}
            pick={picking && canPick(session) ? { on: picked.includes(session.id), full: picked.length >= PREP_LIMITS.batch, toggle: () => pick(session.id) } : null}
            onOpen={() => navigation.go({ script: session.id })}
            onPrepare={() => onPrepare([session.id])}
        />
    )
    return (
        <>
            <PreparationToolbar
                icon={ClipboardList}
                title="Sessões"
                count={sessions.length}
                refreshing={refreshing && !sessions.some(({ run }) => run?.state === "running")}
                actions={
                    editable &&
                    !picking &&
                    ahead.filter(canPick).length > 1 && (
                        <Button size="sm" variant="outline" onClick={() => setPicking(new Set())}>
                            <Sparkles aria-hidden /> Preparar várias
                        </Button>
                    )
                }
            />
            {editable && data.ai.reason && <p className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">{data.ai.reason}</p>}
            {picking && (
                <section aria-label="Escolher sessões para preparar" className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-zinc-950/95 px-3 py-2 text-sm text-white">
                    <p role="status" className="min-w-0 flex-1 basis-52">
                        {picked.length ? `${plural(picked.length, ["sessão escolhida", "sessões escolhidas"])} de até ${PREP_LIMITS.batch}.` : "Marque as sessões que você quer preparar."}
                    </p>
                    <Button size="sm" variant="ghost" onClick={() => setPicking(null)}>
                        Cancelar
                    </Button>
                    <Button size="sm" disabled={!picked.length} onClick={() => onPrepare(picked)}>
                        <Sparkles aria-hidden /> Continuar
                    </Button>
                </section>
            )}
            {chapters.map((chapter) => (
                <section key={chapter.id} aria-label={chapter.title} className="space-y-2">
                    <h4 className="text-xs font-semibold text-white/60">{chapter.title}</h4>
                    <ul className="space-y-2">{ahead.filter((session) => session.chapter.id === chapter.id).map(card)}</ul>
                </section>
            ))}
            {lived.length > 0 && (
                <details open={!ahead.length || undefined}>
                    <summary className="cursor-pointer rounded text-sm text-white/70 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">Já jogadas ou em andamento ({lived.length})</summary>
                    <ul className="space-y-2 pt-2">{lived.map(card)}</ul>
                </details>
            )}
        </>
    )
}

interface CardProps {
    session: PrepSessionDto
    editable: boolean
    available: boolean
    actions: SessionPrepActions
    unsaved: boolean
    nameOf: (id: string) => string | undefined
    pick: { on: boolean; full: boolean; toggle: () => void } | null
    onOpen: () => void
    onPrepare: () => void
}

function SessionCard({ session, editable, available, actions, unsaved, nameOf, pick, onOpen, onPrepare }: CardProps) {
    const { run, timing } = session
    const notice = prepNotice(run)
    const warning = timingWarning(timing)
    const total = timing.required + timing.optional
    const facts = [session.route && `Caminho ${ROUTE_LABELS[session.route.key]}`, session.scenes > 0 && plural(session.scenes, ["cena", "cenas"]), total > 0 && timeText(total)].filter(Boolean).join(" · ")
    return (
        <li data-testid="session-card" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <div className="flex items-start gap-3">
                {pick && <Checkbox className="mt-1" checked={pick.on} disabled={!pick.on && pick.full} aria-label={`Preparar “${session.title}”`} onCheckedChange={pick.toggle} />}
                <div className="min-w-0 flex-1 space-y-1">
                    <button type="button" className="max-w-full break-words rounded text-left font-semibold text-white underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={onOpen}>
                        {session.title}
                    </button>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                        {notice === "ready" ? <PreparedMark /> : !notice && (session.blocks ? "Roteiro seu" : "Sem roteiro")}
                        {facts && <span>{facts}</span>}
                        {unsaved && <span className="text-amber-200">Texto não salvo</span>}
                    </div>
                    {session.summary && <p className="line-clamp-2 break-words text-white/70">{session.summary}</p>}
                    {warning && <p className="text-xs text-amber-200">{warning}</p>}
                </div>
                {editable && !pick && !session.lived && notice !== "running" && (
                    <Button size="sm" variant={session.blocks ? "ghost" : "outline"} disabled={actions.busy} aria-label={`${session.blocks ? "Preparar de novo" : "Preparar"}: ${session.title}`} onClick={onPrepare}>
                        <Sparkles aria-hidden /> {session.blocks ? "Preparar de novo" : "Preparar"}
                    </Button>
                )}
            </div>
            {run && <PrepRun run={run} title={session.title} nameOf={nameOf} editable={editable && !session.lived} available={available} actions={actions} />}
        </li>
    )
}
