"use client"

import { useState } from "react"
import { CalendarClock, Hourglass, Plus, TriangleAlert } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { apiErrorMessage } from "@/lib/api"
import { dateText } from "../../../arcs/calendar"
import { useCampaignArcs } from "../../../hooks/useCampaignArcs"
import { useCampaignPlan } from "../../../hooks/useCampaignPlan"
import { usePreparationView } from "../../../hooks/usePreparationTelemetry"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import type { Campaign } from "../../../types"
import { markOf, type ArcsSection } from "../../../world/links"
import type { PlanNode } from "../../../plan/types"
import { PreparationState } from "../PreparationState"
import type { PreparationNavigation } from "../preparation-navigation"
import { ArcsList, GRID } from "./ArcsList"
import { ArcsSkeleton } from "./ArcsSkeleton"
import { CalendarView } from "./CalendarView"
import { ClockCard } from "./ClockCard"
import { ClockEditor } from "./ClockEditor"
import { ReviewView } from "./ReviewView"
import { SpanDialog } from "./TimeDialogs"
import { ArcsProvider, useArcs } from "./arcs-context"
import { cn } from "@/lib/utils"
import { MARKED } from "../../../hooks/useMarkedPlace"

const NO_NODES: readonly PlanNode[] = []

/** O que os NPCs, as facções e as tramas fazem enquanto o grupo está em outro lugar (DND-141). Só o mestre vê. */
export function ArcsView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const query = useCampaignArcs(campaign.id, active)
    const { plan, run, query: planQuery } = useCampaignPlan(campaign.id, active)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    usePreparationView("calendar", { active: active && !data && navigation.location.arcs === "calendario", ready: false, elements: 0, error: query.error })
    if (!data)
        return query.isError ? (
            <div className="pt-4">
                <ErrorState card size="sm" title="Não foi possível carregar arcos e tempo." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            </div>
        ) : (
            <ArcsSkeleton />
        )
    return (
        <ArcsProvider campaign={campaign} navigation={navigation} data={data} plan={plan ? run : null}>
            <div className="space-y-4 pt-4">
                {(query.isError || planQuery.isError) && (
                    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                        <TriangleAlert className="size-4 shrink-0" aria-hidden />
                        <span className="mr-auto">Não foi possível atualizar. O que está na tela pode estar desatualizado.</span>
                        <Button size="sm" variant="ghost" onClick={() => void Promise.all([query.refetch(), planQuery.refetch()])}>
                            Tentar de novo
                        </Button>
                    </div>
                )}
                {campaign.status !== "active" && (
                    <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/70">
                        Campanha arquivada: arcos e tempo estão disponíveis só para consulta.
                    </p>
                )}
                <Today />
                <Sections nodes={plan?.nodes ?? NO_NODES} />
            </div>
        </ArcsProvider>
    )
}

function Today() {
    const { data, date, editable } = useArcs()
    const [adding, setAdding] = useState(false)
    const calendar = data.calendar.value
    return (
        <section aria-label="Data atual da história" data-mark={markOf("span", "now")} className={cn(MARKED, "flex flex-wrap items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-4")}>
            <CalendarClock className="size-6 shrink-0 text-primary" aria-hidden />
            <div className="mr-auto min-w-0">
                <p className="text-xs text-white/60">Data atual da história</p>
                <p className="break-words text-lg font-semibold text-white" data-testid="story-now">
                    {calendar ? dateText(calendar, data.now, { weekday: true, hour: true }) : date(data.now)}
                </p>
            </div>
            {editable && (
                <Button onClick={() => setAdding(true)}>
                    <Plus aria-hidden /> Registrar tempo
                </Button>
            )}
            {adding && <SpanDialog onClose={() => setAdding(false)} />}
        </section>
    )
}

function Sections({ nodes }: { nodes: readonly PlanNode[] }) {
    const { data, navigation } = useArcs()
    const waiting = data.proposals.length + data.spans.filter((span) => span.hours === null).length
    const section: ArcsSection = navigation.location.arcs ?? "arcos"
    return (
        <>
            <div className="overflow-x-auto">
                <OptionTabs
                    aria-label="Arcos e tempo"
                    options={[
                        { value: "arcos", label: "Arcos" },
                        { value: "relogios", label: "Relógios" },
                        { value: "calendario", label: "Calendário" },
                        { value: "revisar", label: waiting ? `Revisar (${waiting})` : "Revisar" },
                    ]}
                    value={section}
                    onChange={(arcs) => navigation.go({ arcs })}
                />
            </div>
            {section === "arcos" ? <ArcsList nodes={nodes} /> : section === "relogios" ? <Clocks /> : section === "calendario" ? <CalendarView nodes={nodes} /> : <ReviewView />}
        </>
    )
}

function Clocks() {
    const { data, editable } = useArcs()
    const [creating, setCreating] = useState(false)
    // Os que ainda correm primeiro, do mais perto de completar para o mais longe.
    const clocks = [...data.clocks].sort((a, b) => Number(a.completedAt !== null) - Number(b.completedAt !== null) || b.value / b.segments - a.value / a.segments)
    return (
        <div className="space-y-4">
            {editable && clocks.length > 0 && (
                <div className="flex justify-end">
                    <Button onClick={() => setCreating(true)}>
                        <Plus aria-hidden /> Novo relógio
                    </Button>
                </div>
            )}
            <PreparationState status={clocks.length ? "ready" : "empty"} loading={null} empty={{ icon: Hourglass, title: "Nenhum relógio ainda.", description: "Um relógio mede quanto falta para algo acontecer: um ritual, um cerco, uma fuga. Ele propõe avanços quando o tempo passa ou um fato acontece.", action: editable ? { label: "Criar relógio", onClick: () => setCreating(true) } : undefined }}>
                <ul className={GRID} aria-label="Relógios">
                    {clocks.map((clock) => (
                        <li key={clock.id} className="grid min-w-0">
                            <ClockCard clock={clock} />
                        </li>
                    ))}
                </ul>
            </PreparationState>
            {creating && <ClockEditor onClose={() => setCreating(false)} />}
        </div>
    )
}
