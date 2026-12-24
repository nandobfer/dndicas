"use client"

import Link from "next/link"
import { useContext, useState, type ReactNode } from "react"
import { BookText, ClipboardCheck, Images, ScrollText, Trophy } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { GlassCard } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { journalErrorStatus } from "@/features/campaign-shared/journal/JournalWindowShell"
import { IntegrationTabs, type IntegrationTabDef } from "@/features/integrations/components/tabs/IntegrationTabs"
import { ACTIVE_ANALYSIS, ANALYSIS_PLAYER_MESSAGE, type AnalysisStatus } from "../../analysis/constants"
import type { AnalysisItem, SessionAnalysis } from "../../analysis/types"
import { useCampaignRealtime } from "../../hooks/useCampaignRealtime"
import { useAnalysisCommand, useSessionAnalysis } from "../../hooks/useSessionAnalysis"
import { playOf } from "../../play/when"
import { campaignRoutes } from "../../routes"
import type { Campaign } from "../../types"
import { CampaignQuery } from "../call/CampaignCallProvider"
import { AnalysisGallery } from "./AnalysisGallery"
import { AnalysisPlay } from "./AnalysisPlay"
import { AnalysisProgress, analysisHeadline } from "./AnalysisProgress"
import { AnalysisReview, pendingCount } from "./AnalysisReview"
import { AnalysisSections, FeatSections, RecapSections } from "./AnalysisSections"
import { FactButton, FactDialog } from "./OutsideStory"

type Tab = "resumo" | "analise" | "feitos" | "galeria" | "revisao"

/** `/campanhas/[id]/sessoes/[recordingId]/analise` (DND-103). Não depende de a gravação estar compartilhada. */
export function AnalysisPage({ rid }: { rid: string }) {
    const q = useContext(CampaignQuery)
    if (!q?.data || q.isError) return <p>{q?.isLoading ? "Carregando…" : "Campanha indisponível."}</p>
    return <Analysis c={q.data} rid={rid} key={rid + q.data.me.id} />
}

function Analysis({ c, rid }: { c: Campaign; rid: string }) {
    const query = useSessionAnalysis(c, rid)
    const command = useAnalysisCommand(c, rid)
    useCampaignRealtime(c.me.userId, c.id)
    const [tab, setTab] = useState<Tab>("resumo")
    const [fact, setFact] = useState(false)
    const a = query.data
    return (
        <>
            <AnalysisView c={c} query={query} command={command} tab={tab} onTab={setTab} onFact={() => setFact(true)} />
            {a?.owner && c.status === "active" && <FactDialog c={c} rid={a.recordingId} open={fact} onOpenChange={setFact} onDone={() => setTab("revisao")} />}
        </>
    )
}

type ContentProps = { c: Campaign; command: ReturnType<typeof useAnalysisCommand>; tab: Tab; onTab: (tab: Tab) => void; onFact: () => void }
function AnalysisView({ query, ...props }: ContentProps & { query: ReturnType<typeof useSessionAnalysis> }) {
    const { c, command } = props
    const a = query.data
    const back = (
        <Link className="text-primary" href={campaignRoutes.detail(c.id)}>
            ← Voltar à campanha
        </Link>
    )
    if (query.isLoading)
        return (
            <div className="space-y-5" aria-busy="true" aria-label="Carregando análise">
                <Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-96 w-full rounded-xl" />
            </div>
        )
    if (query.isError || !a)
        return (
            <main className="space-y-5">
                {back}
                {journalErrorStatus(query.error) === 404 ? (
                    <EmptyState icon={ScrollText} title="Análise não encontrada" description="Ela não existe ou ainda não foi publicada para você." />
                ) : (
                    <ErrorState title="Não foi possível carregar a análise" onRetry={() => void query.refetch()} />
                )}
            </main>
        )
    return (
        <main className="space-y-5" data-testid="session-analysis-page">
            {back}
            <GlassCard className="space-y-2 p-5">
                <h1 className="text-xl font-bold">{playOf("Análise da sessão", a.startedAt, a.when, (at) => new Date(at).toLocaleString("pt-BR"))}</h1>
                {a.owner && <p className="text-sm text-muted-foreground">Rascunho do mestre: os jogadores só veem o que for publicado.</p>}
            </GlassCard>
            {a.owner && <AnalysisPlay campaignId={c.id} analysis={a} editable={c.status === "active"} />}
            {a.owner && <AnalysisProgress analysis={a} editable={c.status === "active"} command={command} />}
            <Content analysis={a} {...props} />
        </main>
    )
}

function Content({ c, analysis: a, command, tab, onTab, onFact }: ContentProps & { analysis: SessionAnalysis }) {
    const editable = c.status === "active"
    const of = (group: AnalysisItem["group"]) => a.items.filter((item) => item.group === group)
    const recap = of("recap"),
        speech = a.items.find((item) => item.content.key === "speech"),
        analysis = of("analysis"),
        feats = of("feat").filter((item) => item !== speech),
        highlights = of("highlight")
    if (!a.items.length) {
        const running = ACTIVE_ANALYSIS.includes(a.status as AnalysisStatus)
        return (
            <EmptyState icon={ScrollText} title={running ? "A análise está em andamento" : "Nada para mostrar ainda"} description={a.message ?? (a.owner ? "Os resultados aparecem aqui conforme cada etapa termina. Você também pode contar o que aconteceu." : ANALYSIS_PLAYER_MESSAGE)}>
                {a.owner && editable && <FactButton onClick={onFact} />}
            </EmptyState>
        )
    }
    const tabs: IntegrationTabDef<Tab>[] = [
        { id: "resumo", label: "Resumo", icon: ScrollText, badge: recap.length },
        { id: "analise", label: "Análise", icon: BookText, badge: analysis.length + (speech ? 1 : 0) },
        { id: "feitos", label: "Feitos", icon: Trophy, badge: feats.length },
        { id: "galeria", label: "Galeria", icon: Images, badge: highlights.length },
        ...(a.owner ? [{ id: "revisao" as const, label: "Revisão", icon: ClipboardCheck, badge: pendingCount(a.items) }] : []),
    ]
    const empty = (text: string) => <EmptyState icon={ScrollText} title={text} />
    const views: Record<Tab, ReactNode> = {
        resumo: recap.length ? <RecapSections items={recap} startedAt={a.startedAt} /> : empty("Sem resumo desta sessão"),
        analise: analysis.length || speech ? <AnalysisSections items={analysis} speech={speech} startedAt={a.startedAt} /> : empty("Sem análise desta sessão"),
        feitos: feats.length ? <FeatSections items={feats} startedAt={a.startedAt} /> : empty("Nenhum feito nesta sessão"),
        galeria: highlights.length ? <AnalysisGallery c={c} analysis={a} items={highlights} editable={a.owner && editable} /> : empty("Nenhum destaque nesta sessão"),
        revisao: <AnalysisReview c={c} analysis={a} editable={editable} command={command} onFact={onFact} />,
    }
    return (
        <IntegrationTabs tabs={tabs} active={tab} onSelect={onTab} pendingTab={null} onConfirmDiscard={() => undefined} onCancelDiscard={() => undefined} label="Seções da análise">
            {views[tab]}
        </IntegrationTabs>
    )
}

/** Resumo do andamento na página da sessão, com o caminho para a análise. */
export function SessionAnalysisCard({ c, rid }: { c: Campaign; rid: string }) {
    const a = useSessionAnalysis(c, rid).data
    if (!a) return null
    const stages = a.stages ?? []
    const done = stages.filter((s) => s.state === "done").length
    return (
        <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
                <h2 className="font-semibold">Análise da sessão</h2>
                <p className="text-sm text-muted-foreground">
                    {a.status === "none" && !a.owner ? ANALYSIS_PLAYER_MESSAGE : analysisHeadline(a)}
                    {ACTIVE_ANALYSIS.includes(a.status as AnalysisStatus) && stages.length > 0 && ` · ${done} de ${stages.length} etapas`}
                </p>
            </div>
            {(a.owner || a.status === "published") && (
                <Button asChild variant="outline">
                    <Link href={campaignRoutes.analysis(c.id, rid)}>Abrir análise</Link>
                </Button>
            )}
        </GlassCard>
    )
}
