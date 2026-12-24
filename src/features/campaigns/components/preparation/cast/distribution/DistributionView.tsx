"use client"

import { useState } from "react"
import { Loader2, MapPinned, Sparkles, Square, Wand2 } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { apiErrorMessage } from "@/lib/api"
import { isAnalysing } from "../../../../cast/distribution/constants"
import type { DistributionDto } from "../../../../cast/distribution/dto"
import { canAnalyse, countBy, GROUP_LABELS, groupOf, GROUPS, sceneGroups, summaryText, type Group } from "../../../../cast/distribution/view"
import { useCastDistribution, useDistributionActions } from "../../../../hooks/useCastDistribution"
import type { Campaign } from "../../../../types"
import { PreparationToolbar } from "../../PreparationToolbar"
import type { PreparationNavigation } from "../../preparation-navigation"
import { CastSkeleton } from "../CastSkeleton"
import { PlacementDialog } from "./PlacementDialog"
import { SceneCard } from "./SceneCard"

/** Aba "Nas cenas" (DND-157): em que rascunho está cada participante do roteiro, e por quê. */
export function DistributionView({ campaign, navigation, sessionId }: { campaign: Campaign; navigation: PreparationNavigation; sessionId: string }) {
    const query = useCastDistribution(campaign.id, sessionId)
    if (query.data)
        return (
            <>
                {query.isError && (
                    <p role="alert" className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                        Não foi possível atualizar. O que está na tela pode ser antigo.
                    </p>
                )}
                <Distribution campaign={campaign} navigation={navigation} dto={query.data} refreshing={query.isFetching} />
            </>
        )
    if (query.isError) return <ErrorState card size="sm" title="Não foi possível abrir a distribuição." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
    return <CastSkeleton />
}

function Distribution({ campaign, navigation, dto, refreshing }: { campaign: Campaign; navigation: PreparationNavigation; dto: DistributionDto; refreshing: boolean }) {
    const { occurrences, scenes, ai } = dto
    const actions = useDistributionActions(campaign.id, dto.sessionId)
    const editable = dto.canEdit && campaign.status === "active"
    const groups = sceneGroups(dto)
    const [filter, setFilter] = useState<Group>("all")
    const [picked, setMap] = useState<string | null>()
    /** Cenas que a janela da IA já traz marcadas; nulo, fechada. */
    const [asking, ask] = useState<readonly string[] | null>(null)
    // Um mapa por vez: cada um é uma superfície de desenho inteira.
    const openMap = picked === undefined ? (groups.find((group) => group.scene)?.id ?? null) : picked
    const analysing = scenes.some((scene) => isAnalysing(scene.analysis?.state))
    const candidates = scenes.filter(canAnalyse)
    const { go } = navigation
    if (!occurrences.length) return <EmptyState card icon={MapPinned} title="Ninguém para distribuir ainda" description="Quem o roteiro põe em cada cena aparece aqui. Escreva ou prepare o roteiro primeiro." action={{ label: "Voltar ao roteiro", onClick: () => go({ cast: false, castScenes: false }) }} />
    const shown = groups.map((group) => ({ group, rows: filter === "all" ? group.rows : group.rows.filter((row) => groupOf(row) === filter) })).filter(({ rows }) => rows.length)
    return (
        <>
            <PreparationToolbar
                icon={MapPinned}
                title="Elenco nas cenas"
                refreshing={refreshing && !dto.busy}
                actions={
                    editable && (
                        <>
                            {dto.busy && (
                                <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.stop()}>
                                    <Square aria-hidden /> Parar
                                </Button>
                            )}
                            <Button size="sm" variant="outline" disabled={actions.busy || !ai.available || !candidates.length} onClick={() => ask(candidates.filter((scene) => !scene.blocked).map((scene) => scene.id))}>
                                <Sparkles aria-hidden /> Posicionar com IA…
                            </Button>
                            <Button size="sm" disabled={actions.busy || dto.busy} onClick={() => void actions.distribute(null)}>
                                <Wand2 aria-hidden /> Distribuir elenco
                            </Button>
                        </>
                    )
                }
            />
            <p role="status" className="text-sm text-white/75">
                {summaryText(occurrences)}.
                {dto.busy && (
                    <>
                        {" "}
                        <Loader2 className="inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {analysing ? "A IA está analisando as cenas…" : "Distribuindo…"}
                    </>
                )}
            </p>
            <p className="text-xs text-white/60">Tudo fica no rascunho das cenas. Os jogadores só veem quando você ativar a cena ou, na que já está na mesa, usar “Aplicar na mesa” em Cenas. O que você ajusta não muda sozinho.</p>
            {dto.failed && !dto.busy && (
                <p role="alert" className="rounded-xl border border-red-400/25 bg-red-500/10 px-3 py-2 text-sm text-red-100">
                    A distribuição falhou. O que já estava nas cenas não mudou. Use “Distribuir elenco” para tentar de novo.
                </p>
            )}
            {editable && ai.reason && <p className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">{ai.reason} A distribuição sem IA continua valendo.</p>}
            <OptionTabs<Group> aria-label="Mostrar" size="sm" className="flex-wrap" options={GROUPS.map((value) => ({ value, label: `${GROUP_LABELS[value]} (${countBy(occurrences, value)})` }))} value={filter} onChange={setFilter} />
            {shown.length ? (
                shown.map(({ group, rows }) => (
                    <SceneCard
                        key={group.id}
                        group={group}
                        rows={rows}
                        editable={editable}
                        running={dto.busy}
                        ai={ai.available}
                        actions={actions}
                        openMap={openMap}
                        onMap={setMap}
                        behind={scenes.filter((scene) => group.rows.some((row) => row.left.some((item) => item.sceneId === scene.id)))}
                        onAnalyse={() => ask([group.id])}
                        onLink={() => go({ cast: false, castScenes: false })}
                    />
                ))
            ) : (
                <p className="rounded-xl border border-white/10 p-4 text-sm text-white/60">Ninguém nesta situação.</p>
            )}
            {asking && <PlacementDialog campaignId={campaign.id} sessionId={dto.sessionId} scenes={candidates} initial={asking} actions={actions} onClose={() => ask(null)} />}
        </>
    )
}
