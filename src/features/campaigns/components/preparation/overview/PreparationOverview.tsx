"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, BookMarked, CalendarDays, ClipboardList, Compass, Globe2, History, Layers, Mic, Route, TriangleAlert, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../../journal/constants"
import { useCampaignJournalSummary } from "../../../hooks/useCampaignJournal"
import { lostAccess, usePreparationOverview } from "../../../hooks/useCampaignWorld"
import { playDate } from "../../../play/when"
import { looksOneShot } from "../../../oneshot/rules"
import { campaignRoutes } from "../../../routes"
import type { Campaign } from "../../../types"
import { WORLD_KIND_PLURALS, WORLD_KINDS } from "../../../world/constants"
import { NEXT_ACTIONS } from "../../../world/next-action"
import type { PreparationOverviewDto } from "../../../world/types"
import { KIND_ICONS } from "../../journal/JournalEntryList"
import { JournalMasterProvider } from "../../journal/JournalMasterProvider"
import { JournalStateAside, JournalStateEditor } from "../../journal/JournalStateAside"
import { CampaignJournalTargetLink } from "../../journal/journal-navigation"
import { CopiesPanel } from "../../adventures/CopyProgress"
import { ReuseBlock } from "../../adventures/ReuseBlock"
import { RegisterPlayButton } from "../../closing/RegisterPlayButton"
import { PreparationState } from "../PreparationState"
import type { PreparationNavigation } from "../preparation-navigation"
import { ArcsSummary } from "../arcs/ArcsSummary"
import { OneShotOverview } from "../oneshot/OneShotOverview"
import { CoherenceSummary } from "../coherence/CoherenceSummary"
import { DivergenceSummary } from "../timeline/compare/DivergenceSummary"
import { OverviewSkeleton } from "../world/WorldSkeletons"

const sessionDate = (at: number) => new Date(at).toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" })

/** Onde o grupo parou e a próxima ação útil (DND-124). Blocos que não carregam avisam sem derrubar os outros. */
export function PreparationOverview({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const overview = usePreparationOverview(campaign.id, active)
    const summary = useCampaignJournalSummary(campaign.id)
    const data = overview.isError && lostAccess(overview.error) ? undefined : overview.data
    const adventure = campaign.kind === "adventure"
    const oneShot = looksOneShot(campaign)
    /** A one-shot guardada na biblioteca (DND-182): o próximo passo dela é virar outra mesa. */
    const library = adventure && oneShot
    const retry = () => void Promise.all([overview.refetch(), summary.refetch()])
    return (
        <div className="pt-4">
            <PreparationState
                status={data ? "ready" : overview.isError ? "error" : "loading"}
                loading={<OverviewSkeleton />}
                error={{ title: "Não foi possível carregar a visão geral.", description: "Verifique a conexão e tente de novo.", onRetry: retry, retrying: overview.isFetching }}
            >
                {data && (
                    <div className="space-y-4">
                        {(data.failed.length > 0 || overview.isError) && (
                            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                                <TriangleAlert className="size-4 shrink-0" aria-hidden />
                                <span className="mr-auto">{overview.isError ? "Não foi possível atualizar a visão geral." : "Parte da visão geral não carregou."}</span>
                                <Button size="sm" variant="ghost" onClick={retry} disabled={overview.isFetching}>
                                    Tentar de novo
                                </Button>
                            </div>
                        )}
                        <CopiesPanel campaignId={campaign.id} />
                        {/* Na one-shot, o que vem do que já foi jogado continua aparecendo; o resto do caminho é o dela (DND-174). */}
                        {(!oneShot || data.status === "archived" || data.next === "review") && <NextStep campaign={campaign} data={data} navigation={navigation} />}
                        {library && <ReuseBlock campaign={campaign} navigation={navigation} />}
                        {oneShot && <OneShotOverview campaign={campaign} navigation={navigation} active={active} />}
                        {!oneShot && (
                            <>
                                <DivergenceSummary campaignId={campaign.id} enabled={active}>
                                    <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "linha-do-tempo", compare: true, divergence: null, item: null })}>
                                        Comparar <ArrowRight aria-hidden />
                                    </Button>
                                </DivergenceSummary>
                                <ArcsSummary campaignId={campaign.id} enabled={active} navigation={navigation} />
                                <CoherenceSummary campaignId={campaign.id} enabled={active} navigation={navigation} />
                            </>
                        )}
                        <div className={cn("grid items-start gap-4", !library && "lg:grid-cols-2")}>
                            {!library && (
                                <div className="min-w-0 space-y-4">
                                    {!adventure && summary.data && (
                                        <JournalMasterProvider summary={summary.data} preparing>
                                            <JournalStateAside summary={summary.data} color={summary.data.color} preparing />
                                        </JournalMasterProvider>
                                    )}
                                    {!adventure && <Stopped campaignId={campaign.id} data={data} navigation={navigation} />}
                                    <ReuseBlock campaign={campaign} navigation={navigation} />
                                </div>
                            )}
                            <div className="min-w-0 space-y-4">
                                {!oneShot && (
                                    <>
                                        <NextSession data={data} navigation={navigation} />
                                        <World data={data} navigation={navigation} />
                                    </>
                                )}
                                <Entries icon={Compass} title="Mexidos por último" campaignId={campaign.id} items={data.recent} />
                            </div>
                        </div>
                    </div>
                )}
            </PreparationState>
        </div>
    )
}

function Block({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
    return (
        <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4" aria-label={title}>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Icon className="size-4 text-primary" aria-hidden /> {title}
            </h3>
            {children}
        </section>
    )
}

function NextStep({ campaign, data, navigation }: { campaign: Campaign; data: PreparationOverviewDto; navigation: PreparationNavigation }) {
    const summary = useCampaignJournalSummary(campaign.id)
    const [editing, setEditing] = useState(false)
    if (data.status === "archived")
        return (
            <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/70" role="status">
                {campaign.kind === "adventure" ? "Aventura" : "Campanha"} arquivada: a preparação está disponível só para consulta.
            </p>
        )
    if (!data.next) return null
    const step = NEXT_ACTIONS[data.next]
    const draft = summary.data?.state.draft
    // Na mesa, o que mora em outra página abre em outra aba do navegador.
    const link = (href: string) => (
        <Button asChild>
            <Link href={href} {...(navigation.windowed ? { target: "_blank", rel: "noreferrer" } : {})}>
                {step.action} <ArrowRight aria-hidden />
            </Link>
        </Button>
    )
    const button = (onClick: () => void) => (
        <Button onClick={onClick}>
            {step.action} <ArrowRight aria-hidden />
        </Button>
    )
    const actions: Record<typeof data.next, () => ReactNode> = {
        invite: () => link(campaignRoutes.detail(campaign.id)),
        review: () => (data.session ? link(campaignRoutes.analysis(campaign.id, data.session.id)) : null),
        state: () => (draft ? button(() => setEditing(true)) : null),
        publish: () => (draft ? button(() => setEditing(true)) : null),
        scene: () => button(() => navigation.go({ area: "cenas" })),
        record: () => button(() => navigation.go({ area: "mundo", kind: null, status: null, audience: null, q: "", record: null })),
        play: () => (navigation.windowed ? null : link(campaignRoutes.table(campaign.id))),
    }
    return (
        <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-primary/40 bg-primary/10 p-4" aria-label="Próxima ação" data-testid="preparation-next" data-next={data.next}>
            <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-white/60">Próxima ação</p>
                <h3 className="text-lg font-semibold text-white">{step.title}</h3>
                <p className="text-sm text-white/70">{step.text}</p>
            </div>
            {actions[data.next]()}
            {editing && draft && summary.data && (
                <JournalMasterProvider summary={summary.data} preparing>
                    <JournalStateEditor campaignId={campaign.id} draft={draft} mentions={summary.data.state.mentions} catalogImages={summary.data.state.catalogImages} onClose={() => setEditing(false)} />
                </JournalMasterProvider>
            )}
        </section>
    )
}

function Stopped({ campaignId, data, navigation }: { campaignId: string; data: PreparationOverviewDto; navigation: PreparationNavigation }) {
    const { session, chapter, scene, failed } = data
    const missing = (text: string) => <p className="text-sm text-white/60">{text}</p>
    return (
        <Block icon={BookMarked} title="Onde o grupo parou">
            <dl className="space-y-3">
                <div className="space-y-0.5">
                    <dt className="flex items-center gap-1.5 text-xs text-white/50">
                        <Mic className="size-3.5" aria-hidden /> Última sessão
                    </dt>
                    <dd>
                        {session ? (
                            <Link href={session.recording ? campaignRoutes.recording(campaignId, session.recording) : campaignRoutes.analysis(campaignId, session.id)} {...(navigation.windowed ? { target: "_blank", rel: "noreferrer" } : {})} className="text-sm text-white/90 underline-offset-2 hover:underline">
                                {[session.title, playDate(session.startedAt, session.when, sessionDate)].filter(Boolean).join(" · ")}
                            </Link>
                        ) : (
                            missing(failed.includes("session") ? "Não foi possível consultar." : "Nenhuma sessão registrada ainda.")
                        )}
                    </dd>
                    {data.status === "active" && (
                        <dd className="flex flex-wrap gap-2 pt-1">
                            <RegisterPlayButton campaignId={campaignId} />
                            {!session && !failed.includes("session") && (
                                <Button size="sm" variant="ghost" onClick={() => navigation.go({ area: "historico" })}>
                                    <History aria-hidden /> A campanha já começou? Reconstrua o histórico
                                </Button>
                            )}
                        </dd>
                    )}
                </div>
                <div className="space-y-0.5">
                    <dt className="flex items-center gap-1.5 text-xs text-white/50">
                        <BookMarked className="size-3.5" aria-hidden /> Último capítulo
                    </dt>
                    <dd>
                        {chapter ? (
                            <>
                                <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: chapter.id, kind: "chapter" }} className="text-sm font-medium text-white underline-offset-2 hover:underline">
                                    {chapter.title}
                                </CampaignJournalTargetLink>
                                {chapter.masterOnly && <span className="text-xs text-white/50"> · só mestre</span>}
                                {chapter.excerpt && <p className="line-clamp-3 text-sm text-white/70">{chapter.excerpt}</p>}
                            </>
                        ) : (
                            missing(failed.includes("chapter") ? "Não foi possível consultar." : "Nenhum capítulo escrito ainda.")
                        )}
                    </dd>
                </div>
                <div className="space-y-0.5">
                    <dt className="flex items-center gap-1.5 text-xs text-white/50">
                        <Layers className="size-3.5" aria-hidden /> Cena na mesa
                    </dt>
                    <dd>
                        {scene ? (
                            <button type="button" onClick={() => navigation.go({ area: "cenas" })} className="text-left text-sm text-white/90 underline-offset-2 hover:underline">
                                {scene.name}
                            </button>
                        ) : (
                            missing(failed.includes("table") ? "Não foi possível consultar." : "Nenhuma cena ativa.")
                        )}
                    </dd>
                </div>
            </dl>
        </Block>
    )
}

/** A sessão do plano em que a história está ou a que vem depois do momento atual. */
function NextSession({ data, navigation }: { data: PreparationOverviewDto; navigation: PreparationNavigation }) {
    const { nextSession: next, failed, status } = data
    return (
        <Block icon={CalendarDays} title="Próxima sessão">
            {next ? (
                <div className="space-y-0.5">
                    <button type="button" onClick={() => navigation.go({ area: "linha-do-tempo", item: next.id })} className="text-left text-sm font-medium text-white underline-offset-2 hover:underline">
                        {next.title}
                    </button>
                    <p className="text-xs text-white/50">{[next.chapter, next.prepared ? "Preparada" : "Ainda não preparada"].filter(Boolean).join(" · ")}</p>
                    {next.summary && <p className="line-clamp-3 text-sm text-white/70">{next.summary}</p>}
                    <Button size="sm" variant="outline" className="mt-2" onClick={() => navigation.go({ area: "sessoes", script: next.id })}>
                        <ClipboardList aria-hidden /> Abrir roteiro
                    </Button>
                </div>
            ) : failed.includes("plan") ? (
                <p className="text-sm text-white/60">Não foi possível consultar.</p>
            ) : (
                <>
                    <p className="text-sm text-white/60">Nenhuma sessão planejada daqui em diante.</p>
                    {status === "active" && (
                        <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "linha-do-tempo" })}>
                            <Route aria-hidden /> Planejar na linha do tempo
                        </Button>
                    )}
                </>
            )}
        </Block>
    )
}

function World({ data, navigation }: { data: PreparationOverviewDto; navigation: PreparationNavigation }) {
    const { counts } = data
    if (!counts) return null
    return (
        <Block icon={Globe2} title="Mundo da campanha">
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
                {WORLD_KINDS.map((kind) => {
                    const Icon = KIND_ICONS[kind]
                    return (
                        <li key={kind}>
                            <button
                                type="button"
                                onClick={() => navigation.go({ area: "mundo", kind, status: null, audience: null, q: "", record: null })}
                                className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 text-left text-xs text-white/75 transition-colors hover:border-primary/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                                <Icon className="size-3.5 shrink-0 text-primary" aria-hidden />
                                <span className="min-w-0 flex-1 truncate">{WORLD_KIND_PLURALS[kind]}</span>
                                <span className="font-semibold tabular-nums text-white">{counts[kind]}</span>
                            </button>
                        </li>
                    )
                })}
            </ul>
        </Block>
    )
}

function Entries({ icon, title, campaignId, items }: { icon: LucideIcon; title: string; campaignId: string; items: { id: string; kind: JournalEntryKind; title: string }[] }) {
    if (!items.length) return null
    return (
        <Block icon={icon} title={title}>
            <ul className="space-y-1.5 text-sm">
                {items.map((item) => (
                    <li key={item.id} className="flex min-w-0 items-baseline gap-2">
                        <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: item.id, kind: item.kind }} className="min-w-0 truncate text-white/90 underline-offset-2 hover:underline">
                            {item.title}
                        </CampaignJournalTargetLink>
                        <span className="shrink-0 text-xs text-white/50">{JOURNAL_ENTRY_KIND_LABELS[item.kind]}</span>
                    </li>
                ))}
            </ul>
        </Block>
    )
}
