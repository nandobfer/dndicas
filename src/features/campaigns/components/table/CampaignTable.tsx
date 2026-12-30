import { useEffect, useRef, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { Compass, Eye, EyeOff, Layers, Map as MapIcon, MousePointer2, MousePointer2Off } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { Campaign } from "../../types"
import type { Table } from "../../scenes/schema"
import { campaignRoutes } from "../../routes"
import type { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { useCampaignResource } from "../../hooks/useCampaignTable"
import type { PreparationLocation } from "../../world/links"
import { isDetached } from "@/features/desktop/windows/coordinator"
import { DesktopWindows, DesktopWindowsMenu } from "@/features/desktop/windows/DesktopWindows"
import { useRestoredWindows } from "@/features/desktop/windows/useDetachable"
import { onTokenPlacing } from "../../tokens/place-token"
import { onOpenPreparation } from "../../world/open-preparation"
import { CampaignPreparation } from "../preparation/CampaignPreparation"
import { useSessionPreparationNavigation } from "../preparation/preparation-navigation"
import { useSimulatedView } from "../../hooks/useSimulatedView"
import { CombatSheets } from "../combat/CombatSheets"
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
import { TableDock } from "./TableDock"
import { TableHeader } from "./TableHeader"
import { TableParticipants } from "./TableParticipants"
import { TableQuality } from "./TableQuality"
import { EngineDiagnosticsButton } from "./EngineDiagnostics"
import { usePreparationStay } from "../../hooks/usePreparationTelemetry"
import { useTableTelemetry } from "../../hooks/useTableTelemetry"
import { MapEngineContext, MeasureEngineContext, useTableEngine } from "../../hooks/useTableEngine"
import { useEngineTelemetry } from "../../hooks/useEngineTelemetry"
import { usePublishedMap } from "../../hooks/usePublishedMap"
import { useTableResources } from "../../hooks/useTableResources"
import type { ToolMemory } from "../../hooks/useTableTools"
import type { TableSignals } from "../../table/telemetry"
import { useCampaignFloors } from "../../hooks/useCampaignFloors"
import { EmptyTable } from "./EmptyTable"
import { FloorCurtain } from "../floors/FloorCurtain"
import { FloorRequests, FloorRequestsMenu } from "../floors/FloorRequests"
import { FloorSwitcher } from "../floors/FloorSwitcher"
import { HistoryButton, SceneLessHistory } from "../dice/TableDiceHistory"

const PREPARATION = { kind: "preparation", key: "preparation" } as const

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
    useEffect(() => onTokenPlacing(campaign.id, () => !isDetached(PREPARATION.key) && open(undefined)), [campaign.id])
    const [history, showHistory] = useState(false),
        [tight, setTight] = useState(false)
    const disconnected = paused || table.paused
    const { room, publish, toggle, hidden, hide } = useTableSession(campaign, disconnected ? undefined : scene?.id, table.data?.version)
    const engine = useTableEngine()
    useEngineTelemetry(engine, campaign.id)
    const accepted = useTableTelemetry(signals, room, { scene: table.data && (scene ? `${scene.id}:${table.data.version}` : null), lost: !!table.lost, disconnected })
    const usable = useTableResources(engine, campaign, scene, !!table.lost, accepted)
    const published = usePublishedMap(campaign, scene)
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
    const simulating = useSimulatedView(room)
    const { compact, side } = useTableShell()
    const toolMemory = useRef<ToolMemory>(null)
    const reconnecting = disconnected || (!!room && !room.ready)
    return (
        // O mapa vai de borda a borda. Só os controles sobre ele recuam, pelas variáveis `--table-*` do `globals.css`.
        <DesktopWindows userId={campaign.me.userId} campaignId={campaign.id} role={campaign.me.role} simulating={simulating}>
        <MapEngineContext.Provider value={engine.maps}>
            <section data-campaign-table className="fixed inset-0 flex flex-col overflow-hidden">
                <TableHeader
                    back={campaignRoutes.detail(campaign.id)}
                    campaign={campaign.name}
                    title={compact ? (scene?.name ?? "Na mesa") : `Na mesa: ${scene?.name ?? "—"}`}
                    participants={<TableParticipants campaign={campaign} room={room} presence={presence} compact={compact} floors={!!scene?.floor} />}
                    call={<TableCallControls />}
                    compact={compact}
                >
                    <FloorSwitcher campaign={campaign} floors={floors} />
                    {tight && <FloorRequestsMenu campaign={campaign} floors={floors} />}
                    {!table.lost && <CampaignSound campaign={campaign} room={room} paused={disconnected} />}
                    <RecordingPanel compact />
                    {room && (
                        <>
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
                    <div id="campaign-map-controls" className="empty:hidden" />
                    <DesktopWindowsMenu />
                    <TableQuality />
                    <EngineDiagnosticsButton engine={engine} />
                </TableHeader>
                <TableCallOverlay onTight={setTight} />
                {!tight && <FloorRequests campaign={campaign} floors={floors} />}
                <FloorCurtain table={table.data} />
                {reconnecting && (
                    <div className="pointer-events-none absolute inset-x-0 top-[calc(var(--table-top)_+_0.5rem)] z-40 flex justify-center px-4">
                        <p role="status" className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/15 bg-slate-950/90 px-3 py-1.5 text-sm text-amber-400 shadow-xl">
                            {disconnected && table.lost ? "Acesso indisponível." : "Reconectando à mesa…"}
                            {disconnected && (
                                <Button variant="ghost" size="sm" onClick={() => void table.refetch()}>
                                    Tentar novamente
                                </Button>
                            )}
                        </p>
                    </div>
                )}
                <CombatSheets lost={!!table.lost}>
                {scene ? (
                    <TableContext.Provider value={room}>
                        <MeasureEngineContext.Provider value={engine}>
                            <TokenWorkspace
                                key={`${scene.id}:${scene.imageRevision}`}
                                map={scene}
                                campaign={campaign}
                                publication={table.data?.version}
                                paused={disconnected}
                                floors={floors}
                                observe={observe}
                                usable={usable}
                                published={published}
                                toolMemory={toolMemory}
                            />
                        </MeasureEngineContext.Provider>
                    </TableContext.Provider>
                ) : (
                    <div className="relative grid min-h-0 flex-1 place-content-center justify-items-center gap-3 overflow-y-auto bg-black/15 pb-[calc(var(--table-bottom)_+_1rem)] pl-[calc(var(--table-left)_+_1rem)] pr-[calc(var(--table-right)_+_1rem)] pt-[calc(var(--table-top)_+_1rem)] text-center">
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
                </CombatSheets>
                {owner && !table.lost && <RestoredPreparation open={() => prepare("central")} />}
                {/* Perder o acesso desmonta tudo de uma vez: a saída animada fica do lado de dentro da condição. */}
                {owner && !table.lost && (
                    <AnimatePresence>
                        {panel && (
                            <PreparationWindow
                                key="preparation"
                                detach={PREPARATION}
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
        </MapEngineContext.Provider>
        </DesktopWindows>
    )
}

function RestoredPreparation({ open }: { open: () => void }) {
    useRestoredWindows("preparation", true, () => {
        open()
        return true
    })
    return null
}
