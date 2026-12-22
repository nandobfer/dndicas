import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Compass, Eye, EyeOff, Layers, Map as MapIcon, MousePointer2, MousePointer2Off } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { campaignHeight } from "@/features/campaign-shared/layout"
import type { Campaign } from "../../types"
import type { Table } from "../../scenes/schema"
import { campaignRoutes } from "../../routes"
import { presenceLabel, type useCampaignPresence } from "../../hooks/useCampaignRealtime"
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
import { CampaignSound } from "../sound/SoundWindow"
import { CampaignJournalButton } from "../journal/JournalWindow"
import { TableCallControls } from "../call/CallControls"
import { TableCallOverlay } from "../call/TableCallOverlay"
import { RecordingPanel } from '../recordings/RecordingPanel'
import { HistoryButton, SceneLessHistory } from "../dice/TableDiceHistory"

export default function CampaignTable({
    campaign,
    presence,
    paused,
}: {
    campaign: Campaign
    presence: ReturnType<typeof useCampaignPresence>
    paused: boolean
}) {
    const table = useCampaignResource<Table>(campaign, "table"),
        owner = campaign.me.role === "owner",
        scene = table.data?.activeScene
    const [panel, open] = useState<"central" | "scenes" | "create">()
    const [attention, call] = useState(0)
    const navigation = useSessionPreparationNavigation(campaign.me.userId, campaign.id)
    const { go } = navigation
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
    return (
        <section data-campaign-table className={`relative flex min-h-80 flex-col gap-2 ${campaignHeight}`}>
            <header className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-black/20 p-2 backdrop-blur-xl">
                <Button asChild variant="ghost" size="sm">
                    <Link href={campaignRoutes.detail(campaign.id)}>
                        <ArrowLeft />
                        Voltar ao lobby
                    </Link>
                </Button>
                <div className="mr-auto min-w-0">
                    <p className="truncate text-xs text-muted-foreground">{campaign.name}</p>
                    <h1 className="truncate font-semibold">Na mesa: {scene?.name ?? "—"}</h1>
                </div>
                <div aria-label="Participantes" className="flex max-w-full gap-2 overflow-auto">
                    {campaign.members.map((m) => (
                        <div key={m.id} className="flex shrink-0 items-center gap-1 text-xs">
                            <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-8" />
                            <div>
                                <p style={{ color: m.primaryColor }}>{m.name}</p>
                                {room?.ready && Array.from(room.members.values()).includes(m.id)
                                    ? "Na mesa"
                                    : presenceLabel(room?.ready && presence ? { ...presence, table: [] } : presence, m.userId)}
                            </div>
                        </div>
                    ))}
                </div>
                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1 max-sm:[&_button]:px-1.5">
                    <TableCallControls />
                    {!table.lost && <CampaignSound campaign={campaign} room={room} paused={disconnected} />}
                    <RecordingPanel compact />
                    {room && (
                        <>
                            {!room.ready && (
                                <span role="status" className="text-xs text-amber-400">
                                    Reconectando à mesa…
                                </span>
                            )}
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
                    {!table.lost && <CampaignJournalButton campaignId={campaign.id} data-testid="table-journal-button" />}
                    <div id="campaign-combat-controls" className="empty:hidden" />
                    <div id="campaign-history-controls" className="empty:hidden">
                        {!scene && table.data && <HistoryButton open={history} toggle={() => showHistory(!history)} />}
                    </div>
                </div>
            </header>
            <TableCallOverlay />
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
                    />
                </TableContext.Provider>
            ) : (
                <div className="relative grid flex-1 place-content-center justify-items-center gap-3 rounded-2xl border border-dashed bg-black/15 p-4 text-center">
                    <MapIcon className="size-10 text-primary" />
                    {table.data ? (
                        <>
                            <h2 className="text-xl font-semibold">{owner ? "Nenhuma cena publicada." : "Aguardando uma cena."}</h2>
                            <p className="text-muted-foreground">
                                {owner ? "Prepare uma cena para começar a aventura." : "O mestre ainda não publicou uma cena nesta mesa."}
                            </p>
                            <Button variant="secondary" aria-expanded={history} onClick={() => showHistory(!history)}>
                                Histórico de dados
                            </Button>
                            {history && <SceneLessHistory campaign={campaign} close={() => showHistory(false)} />}
                            {owner && (
                                <div className="flex gap-2">
                                    <Button disabled={!!panel || disconnected} onClick={() => prepare("create", { area: "cenas" })}>
                                        Criar cena
                                    </Button>
                                    <Button variant="secondary" onClick={() => prepare("scenes", { area: "cenas" })}>
                                        Abrir cenas
                                    </Button>
                                </div>
                            )}
                        </>
                    ) : !disconnected ? (
                        "Carregando mesa…"
                    ) : null}
                </div>
            )}
            {owner && panel && !table.lost && (
                <PreparationWindow title={`Preparação · Na mesa: ${scene?.name ?? "—"}`} attention={attention} close={() => open(undefined)}>
                    <CampaignPreparation campaign={campaign} paused={disconnected} start={panel === "central" ? undefined : panel} presence={presence} navigation={navigation} />
                </PreparationWindow>
            )}
        </section>
    )
}
