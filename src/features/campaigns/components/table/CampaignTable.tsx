import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AnimatePresence } from "framer-motion"
import { ArrowLeft, Compass, Ellipsis, Eye, EyeOff, Layers, Map as MapIcon, MousePointer2, MousePointer2Off } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { campaignHeight } from "@/features/campaign-shared/layout"
import type { Campaign } from "../../types"
import type { Table } from "../../scenes/schema"
import { campaignRoutes } from "../../routes"
import type { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { useCampaignResource } from "../../hooks/useCampaignTable"
import type { PreparationLocation } from "../../world/links"
import { onTokenPlacing } from "../../tokens/place-token"
import { onOpenPreparation } from "../../world/open-preparation"
import { CampaignPreparation } from "../preparation/CampaignPreparation"
import { useSessionPreparationNavigation } from "../preparation/preparation-navigation"
import { TokenWorkspace } from "../tokens/TokenWorkspace"
import { TableContext, useTableSession } from "../../table/realtime/session"
import { PreparationWindow } from "./PreparationWindow"
import { MediaWindow } from "../media/MediaWindow"
import { DocumentPresenter } from "../documents/DocumentPresenter"
import { ShieldButton } from "../shield/ShieldButton"
import { CampaignSound } from "../sound/SoundWindow"
import { CampaignJournalButton } from "../journal/JournalWindow"
import { TableCallControls } from "../call/CallControls"
import { TableCallOverlay } from "../call/TableCallOverlay"
import { RecordingPanel } from '../recordings/RecordingPanel'
import { useTableShell } from "../../hooks/useTableShell"
import { closeDock, toggleDock, useDock } from "../../table/dock"
import { TableDock } from "./TableDock"
import { TableParticipants } from "./TableParticipants"
import { TableQuality } from "./TableQuality"
import { usePreparationStay } from "../../hooks/usePreparationTelemetry"
import { useTableTelemetry } from "../../hooks/useTableTelemetry"
import type { TableSignals } from "../../table/telemetry"
import { useCampaignFloors } from "../../hooks/useCampaignFloors"
import { EmptyTable } from "./EmptyTable"
import { FloorCurtain } from "../floors/FloorCurtain"
import { FloorRequests } from "../floors/FloorRequests"
import { FloorSwitcher } from "../floors/FloorSwitcher"
import { HistoryButton, SceneLessHistory } from "../dice/TableDiceHistory"

export default function CampaignTable({
    campaign,
    presence,
    paused,
    signals,
}: {
    campaign: Campaign
    presence: ReturnType<typeof useCampaignPresence>
    paused: boolean
    signals?: TableSignals
}) {
    const table = useCampaignResource<Table>(campaign, "table"),
        owner = campaign.me.role === "owner",
        scene = table.data?.activeScene
    const [panel, open] = useState<"central" | "scenes" | "create">()
    const [attention, call] = useState(0)
    const navigation = useSessionPreparationNavigation(campaign.me.userId, campaign.id)
    const { go } = navigation
    usePreparationStay(owner)
    /** Sem destino, a central volta para onde o mestre estava. */
    function prepare(mode: "central" | "scenes" | "create", to?: Partial<PreparationLocation>) {
        if (to) go(to)
        open((current) => current ?? mode)
        call((count) => count + 1)
    }
    useEffect(() => {
        if (!owner) return
        return onOpenPreparation((request, handled) => {
            if (handled || request.campaignId !== campaign.id) return false
            go({ area: "mundo", record: request.recordId })
            open((current) => current ?? "central")
            call((count) => count + 1)
            return true
        })
    }, [owner, campaign.id, go])
    useEffect(() => onTokenPlacing(campaign.id, () => open(undefined)), [campaign.id])
    const [history, showHistory] = useState(false)
    const disconnected = paused || table.paused
    const { room, publish, toggle, hidden, hide } = useTableSession(campaign, disconnected ? undefined : scene?.id, table.data?.version)
    const usable = useTableTelemetry(signals, room, { scene: table.data && (scene ? `${scene.id}:${table.data.version}` : null), lost: !!table.lost, disconnected })
    const floors = useCampaignFloors(campaign, table.data, disconnected)
    // "Ver como" de quem está em outro andar: o mestre vai até lá e a visão abre quando a sala do andar responder.
    const following = useRef<{ sceneId: string; member: string }>(undefined),
        opened = !!room?.ready
    useEffect(() => {
        const target = following.current
        if (!opened || !room || !target || room.sceneId !== target.sceneId) return
        following.current = undefined
        room.observe(target.member)
    }, [opened, room])
    function observe(member: string) {
        const at = floors.state?.floors.find((f) => f.members?.includes(member))
        if (!at || at.id === scene?.id) return room?.observe(member)
        following.current = { sceneId: at.id, member }
        floors.visit(at.id, { onError: () => (following.current = undefined) })
    }
    const { compact, side } = useTableShell(),
        more = useDock().panel === "more"
    const reconnecting = room && !room.ready && (
        <span role="status" className="shrink-0 text-xs text-amber-400">
            {compact ? "Reconectando…" : "Reconectando à mesa…"}
        </span>
    )
    return (
        <section data-campaign-table className={`relative flex min-h-80 flex-col gap-2 ${campaignHeight}`}>
            <header data-table-header className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-black/20 p-2 backdrop-blur-xl">
                <Button asChild variant="ghost" size="sm">
                    <Link data-touch-link href={campaignRoutes.detail(campaign.id)} aria-label={compact ? "Voltar ao lobby" : undefined}>
                        <ArrowLeft />
                        {!compact && "Voltar ao lobby"}
                    </Link>
                </Button>
                <div className="mr-auto min-w-0">
                    {!compact && <p className="truncate text-xs text-muted-foreground">{campaign.name}</p>}
                    <h1 className="truncate font-semibold max-md:text-sm">
                        {!compact && "Na mesa: "}
                        {scene?.name ?? (compact ? "Na mesa" : "—")}
                    </h1>
                </div>
                <FloorSwitcher campaign={campaign} floors={floors} />
                {compact && reconnecting}
                <TableParticipants campaign={campaign} room={room} presence={presence} compact={compact} floors={!!scene?.floor} />
                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1 max-sm:[&_button]:px-1.5">
                    {compact && (
                        <Button size="sm" variant={more ? "default" : "ghost"} aria-label="Mais opções da mesa" aria-expanded={more} onClick={() => toggleDock("more")}>
                            <Ellipsis />
                        </Button>
                    )}
                    <div data-table-panel-of="call" className="contents">
                        <TableCallControls />
                    </div>
                    {/* Em tela pequena é o painel Mais: escolher uma ação fecha o painel e mostra a janela dela. */}
                    <div
                        data-table-panel-of="more"
                        className="contents"
                        onClick={(e) => {
                            if (e.target instanceof Element && e.target.closest("button:not([aria-haspopup=menu]), [role=menuitem]")) closeDock("more")
                        }}
                    >
                        {!table.lost && <CampaignSound campaign={campaign} room={room} paused={disconnected} />}
                        <RecordingPanel compact />
                        {room && (
                            <>
                                {!compact && reconnecting}
                                <Button size="sm" variant="ghost" onClick={() => hide(!hidden)}>
                                    {hidden ? <Eye /> : <EyeOff />}
                                    {hidden ? "Mostrar cursores" : "Ocultar cursores"}
                                </Button>
                                {owner && (
                                    <Button size="sm" variant="ghost" onClick={() => toggle(!publish)}>
                                        {publish ? <MousePointer2Off /> : <MousePointer2 />}
                                        {publish ? "Ocultar meu cursor" : "Compartilhar meu cursor"}
                                    </Button>
                                )}
                            </>
                        )}
                        {owner && (
                            <>
                                {!table.lost && <ShieldButton campaign={campaign} paused={disconnected} openScript={(script) => prepare("central", { area: "sessoes", script })} openScenes={() => prepare("scenes", { area: "cenas" })} />}
                                <Button size="sm" variant="outline" onClick={() => prepare("central")} disabled={!table.data} aria-haspopup="dialog">
                                    <Compass />
                                    Preparação
                                </Button>
                                <Button size="sm" onClick={() => prepare("scenes", { area: "cenas" })} disabled={!table.data}>
                                    <Layers />
                                    Cenas
                                </Button>
                            </>
                        )}
                        {!table.lost && <MediaWindow campaign={campaign} presence={presence} room={room} place={!!scene && !disconnected} />}
                        {!table.lost && <DocumentPresenter campaign={campaign} room={room} />}
                        {!table.lost && <CampaignJournalButton campaignId={campaign.id} data-testid="table-journal-button" />}
                        <div id="campaign-combat-controls" className="empty:hidden" />
                        <div id="campaign-history-controls" className="empty:hidden">
                            {!scene && table.data && <HistoryButton open={history} toggle={() => showHistory(!history)} />}
                        </div>
                        <TableQuality />
                    </div>
                </div>
            </header>
            <TableCallOverlay />
            <FloorRequests campaign={campaign} floors={floors} />
            <FloorCurtain table={table.data} />
            {disconnected && (
                <p role="status" className="text-sm text-amber-400">
                    {table.lost ? "Acesso indisponível." : "Reconectando à mesa…"}{" "}
                    <Button variant="ghost" size="sm" onClick={() => void table.refetch()}>
                        Tentar novamente
                    </Button>
                </p>
            )}
            {scene ? (
                <TableContext.Provider value={room}>
                    <TokenWorkspace
                        key={`${scene.id}:${scene.imageRevision}`}
                        map={scene}
                        campaign={campaign}
                        publication={table.data?.version}
                        paused={disconnected}
                        floors={floors}
                        observe={observe}
                        usable={usable}
                    />
                </TableContext.Provider>
            ) : (
                <div className="relative grid flex-1 place-content-center justify-items-center gap-3 rounded-2xl border border-dashed bg-black/15 p-4 text-center">
                    <MapIcon className="size-10 text-primary" />
                    {table.data ? (
                        <>
                            <h2 className="text-xl font-semibold">{owner ? "Nenhuma cena ativa" : "Aguardando uma cena"}</h2>
                            {owner ? (
                                <EmptyTable campaign={campaign} paused={disconnected} disabled={!!panel || disconnected} open={(section) => prepare(section, { area: "cenas" })} />
                            ) : (
                                <p className="text-muted-foreground">O mapa aparece aqui quando o mestre escolher uma cena.</p>
                            )}
                            <Button variant="secondary" aria-expanded={history} onClick={() => showHistory(!history)}>
                                Histórico de dados
                            </Button>
                            {history && <SceneLessHistory campaign={campaign} close={() => showHistory(false)} />}
                        </>
                    ) : !disconnected ? (
                        "Carregando mesa…"
                    ) : null}
                </div>
            )}
            {/* Perder o acesso desmonta tudo de uma vez: a saída animada fica do lado de dentro da condição. */}
            {owner && !table.lost && (
                <AnimatePresence>
                    {panel && (
                        <PreparationWindow
                            key="preparation"
                            title={`Preparação · Na mesa: ${scene?.name ?? "—"}`}
                            attention={attention}
                            close={() => open(undefined)}
                        >
                            <CampaignPreparation campaign={campaign} paused={disconnected} start={panel === "central" ? undefined : panel} presence={presence} navigation={navigation} />
                        </PreparationWindow>
                    )}
                </AnimatePresence>
            )}
            {compact && <TableDock side={side} />}
        </section>
    )
}
