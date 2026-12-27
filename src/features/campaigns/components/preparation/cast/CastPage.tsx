"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, MapPin, MapPinned, SlidersHorizontal, Sparkles, Users } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import type { PrepareImages } from "../../../cast/constants"
import type { CastDto, CastMemberDto } from "../../../cast/dto"
import { canPlace, canPrepare, castStatus, type CastStatus } from "../../../cast/view"
import { useCampaignCast, useCastActions } from "../../../hooks/useCampaignCast"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { formatPlace } from "../../../materials/references"
import type { SourceRef } from "../../../structure/types"
import type { Campaign } from "../../../types"
import { plural } from "../materials/materials-ui"
import { WindowTabs } from "../../window/WindowTabs"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { ProposalTextProvider, type ProposalTextScope } from "../structure/structure-context"
import { CastAdjustDialog } from "./CastAdjustDialog"
import { CastCard } from "./CastCard"
import { CastDetail } from "./CastDetail"
import { CastPlaceDialog } from "./CastPlaceDialog"
import { CastPrepareDialog } from "./CastPrepareDialog"
import { CastSkeleton } from "./CastSkeleton"
import { DistributionView } from "./distribution/DistributionView"

const GROUPS: readonly { title: string; hint?: string; has: readonly CastStatus[] }[] = [
    { title: "Precisa de escolha", hint: "Há mais de uma pessoa ou criatura possível. Ficam fora do lote até você escolher.", has: ["choice"] },
    { title: "Precisa de decisão", hint: "A ficha existe, mas traz dois números que não combinam.", has: ["decide"] },
    { title: "Falta preparar", has: ["working", "todo"] },
    { title: "Com falha", has: ["failed"] },
    { title: "Prontos", has: ["ready"] },
    { title: "Fora do roteiro", hint: "Saíram do roteiro. As fichas continuam em NPCs.", has: ["gone"] },
]
const NOBODY = new Map<string, never>()

interface PageProps {
    campaign: Campaign
    navigation: PreparationNavigation
    sessionId: string
    title: string | null
    /** Na central da one-shot (DND-174) a aba já é o caminho de volta. */
    tabbed?: boolean
}

/** Elenco da mesa (DND-135): quem o roteiro cita, com ficha, retrato e token. */
export function CastPage({ campaign, navigation, sessionId, title, tabbed }: PageProps) {
    const query = useCampaignCast(campaign.id, sessionId)
    const back = useRef<HTMLButtonElement>(null)
    useEffect(() => back.current?.focus({ preventScroll: true }), [])
    const gone = query.isError && lostAccess(query.error)
    return (
        <section aria-label="Elenco da mesa" data-testid="cast-page" className="space-y-4">
            {!tabbed && (
                <Button ref={back} size="sm" variant="ghost" onClick={() => navigation.go({ cast: false, castScenes: false })}>
                    <ArrowLeft aria-hidden /> Voltar ao roteiro
                </Button>
            )}
            {title && <p className="text-xs text-white/60">{title}</p>}
            {query.data && !gone ? (
                <>
                    {query.isError && (
                        <p role="alert" className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                            Não foi possível atualizar. O que está na tela pode ser antigo.
                        </p>
                    )}
                    <WindowTabs<"participantes" | "cenas">
                        label="Partes do elenco"
                        active={navigation.location.castScenes ? "cenas" : "participantes"}
                        onSelect={(tab) => navigation.go({ castScenes: tab === "cenas" })}
                        tabs={[
                            { id: "participantes", label: "Participantes", Icon: Users, content: <Cast campaign={campaign} navigation={navigation} dto={query.data} refreshing={query.isFetching} /> },
                            { id: "cenas", label: "Nas cenas", Icon: MapPinned, content: <DistributionView campaign={campaign} navigation={navigation} sessionId={sessionId} /> },
                        ]}
                    />
                </>
            ) : gone ? (
                <EmptyState card size="sm" title="Sessão não encontrada" description="Ela pode ter saído do plano ou sido unida a outra." />
            ) : query.isError ? (
                <ErrorState card size="sm" title="Não foi possível abrir o elenco." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <CastSkeleton />
            )}
        </section>
    )
}

type Dialog = { type: "prepare"; ids: readonly string[]; images?: PrepareImages; fix?: true } | { type: "place" | "adjust"; ids: readonly string[] }

function Cast({ campaign, navigation, dto, refreshing }: { campaign: Campaign; navigation: PreparationNavigation; dto: CastDto; refreshing: boolean }) {
    const { members, sessionId } = dto
    const actions = useCastActions(campaign.id, sessionId)
    const editable = dto.canEdit && campaign.status === "active"
    const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
    const [opened, open] = useState<string | null>(null)
    const [dialog, ask] = useState<Dialog | null>(null)
    const chosen = members.filter((member) => picked.has(member.id))
    const toggle = (id: string) =>
        setPicked((before) => {
            const next = new Set(before)
            if (!next.delete(id)) next.add(id)
            return next
        })
    const pending = members.filter((member) => canPrepare(member) && (["todo", "failed"].includes(castStatus(member)) || (castStatus(member) === "decide" && member.fix.available)))
    const scope = chosen.length ? chosen : null
    const toPrepare = scope ? scope.filter(canPrepare) : pending
    const toPlace = (scope ?? members).filter(canPlace)
    const of = (ids: readonly string[]) => members.filter((member) => ids.includes(member.id))
    const ids = (rows: readonly CastMemberDto[]) => rows.map((member) => member.id)
    const detail = members.find((member) => member.id === opened)
    const { go } = navigation
    const openSource = useCallback((ref: SourceRef) => go({ area: "materiais", material: ref.materialId, version: ref.version, place: formatPlace(ref), term: "", prep: null, tab: null, fromProposal: true }), [go])
    const text = useMemo<ProposalTextScope>(() => ({ campaignId: campaign.id, items: NOBODY, mentions: [], known: NOBODY, sources: dto.sources, open: () => undefined, openSource }), [campaign.id, dto.sources, openSource])
    if (!members.length) return <EmptyState card icon={Users} title="Ninguém no roteiro ainda" description="O elenco sai dos NPCs e dos encontros do roteiro. Escreva ou prepare o roteiro primeiro." action={{ label: "Voltar ao roteiro", onClick: () => go({ cast: false }) }} />
    return (
        <ProposalTextProvider value={text}>
            <PreparationToolbar
                icon={Users}
                title="Elenco da mesa"
                count={members.length}
                refreshing={refreshing && !members.some((member) => member.busy)}
                actions={
                    editable && (
                        <>
                            <Button size="sm" variant="outline" disabled={actions.busy || !toPlace.length} onClick={() => ask({ type: "place", ids: ids(toPlace) })}>
                                <MapPin aria-hidden /> Levar à cena…
                            </Button>
                            <Button size="sm" disabled={actions.busy || !toPrepare.length} onClick={() => ask({ type: "prepare", ids: ids(toPrepare) })}>
                                <Sparkles aria-hidden /> Preparar {toPrepare.length > 0 && toPrepare.length}
                            </Button>
                        </>
                    )
                }
            />
            {editable && dto.ai.reason && <p className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">{dto.ai.reason} As fichas do catálogo continuam disponíveis.</p>}
            {scope && editable && (
                <section aria-label="Escolhidos" className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-zinc-950/95 px-3 py-2 text-sm text-white">
                    <p role="status" className="min-w-0 flex-1 basis-52">
                        {plural(scope.length, ["participante escolhido", "participantes escolhidos"])}. Preparar e levar à cena valem só para eles.
                    </p>
                    <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                        Limpar
                    </Button>
                    <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => ask({ type: "adjust", ids: ids(scope) })}>
                        <SlidersHorizontal aria-hidden /> Ajustar…
                    </Button>
                </section>
            )}
            {GROUPS.map(({ title, hint, has }) => {
                const rows = members.filter((member) => has.includes(castStatus(member)))
                return (
                    rows.length > 0 && (
                        <section key={title} aria-label={title} className="space-y-2">
                            <h4 className="text-sm font-semibold text-white/80">
                                {title} <span className="text-white/50">({rows.length})</span>
                            </h4>
                            {hint && <p className="text-xs text-white/60">{hint}</p>}
                            <ul className="space-y-2">
                                {rows.map((member) => (
                                    <CastCard
                                        key={member.id}
                                        member={member}
                                        editable={editable}
                                        busy={actions.busy}
                                        picked={picked.has(member.id)}
                                        onPick={() => toggle(member.id)}
                                        onOpen={() => open(member.id)}
                                        onRetry={() => ask({ type: "prepare", ids: [member.id], images: member.image.kind === "generate" ? "generate" : "existing" })}
                                        onCancel={() => void actions.cancel(member)}
                                    />
                                ))}
                            </ul>
                        </section>
                    )
                )
            })}
            {detail && <CastDetail key={detail.id} campaign={campaign} dto={dto} member={detail} editable={editable} actions={actions} onPrepare={(images, fix) => ask({ type: "prepare", ids: [detail.id], images, fix })} onClose={() => open(null)} />}
            {dialog?.type === "prepare" && <CastPrepareDialog campaignId={campaign.id} sessionId={sessionId} members={of(dialog.ids)} initial={dialog.images} fix={dialog.fix} actions={actions} onClose={() => ask(null)} />}
            {dialog?.type === "place" && <CastPlaceDialog scenes={dto.scenes} members={of(dialog.ids)} actions={actions} onClose={() => ask(null)} />}
            {dialog?.type === "adjust" && <CastAdjustDialog members={of(dialog.ids)} players={dto.players} actions={actions} onClose={() => ask(null)} />}
        </ProposalTextProvider>
    )
}
