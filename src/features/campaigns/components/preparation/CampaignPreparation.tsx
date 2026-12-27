"use client"
import { useId, useLayoutEffect, useRef, useState, lazy, Suspense } from "react"
import { MotionConfig } from "framer-motion"
import { ClipboardList, Compass, FileStack, Globe2, History as Past, Hourglass, Layers, MapPinned, Route, ScanSearch, Users, Shield, Sparkles, Waypoints, Map as MapIcon } from "lucide-react"
import { CampaignMaps } from "../maps/CampaignMaps"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import { usePreparationPlace } from "../../hooks/usePreparationTelemetry"
import { useMarkedPlace } from "../../hooks/useMarkedPlace"
import type { Campaign } from "../../types"
import type { PreparationArea } from "../../world/constants"
import { looksOneShot } from "../../oneshot/rules"
import type { CharacterRequest } from "../lobby/character-request"
import { CampaignCharacters } from "./CampaignCharacters"
import { CampaignNpcs } from "./CampaignNpcs"
import { Library } from "../media/ImageSourcePicker"
import { Library as Books } from "lucide-react"
import { PreparationPanel, type PreparationTab } from "./PreparationPanel"
import { LibrarySkeleton, ScenesSkeleton } from "./PreparationSkeletons"
import { PreparationNavigationProvider, type PreparationNavigation } from "./preparation-navigation"
import { PreparationOverview } from "./overview/PreparationOverview"
import { PregenBank } from "./pregens/PregenBank"
import { BackToMore, MoreResources } from "./oneshot/MoreResources"
import { isSessionTab, ONE_SHOT_PLACES, ONE_SHOT_TABS, oneShotTab, type OneShotTab } from "./oneshot/one-shot-tabs"
import { PreparationLinks } from "./world/PreparationLinks"
import { WorldView } from "./world/WorldView"
import { TimelineSkeleton } from "./timeline/TimelineSkeleton"
import { MaterialsSkeleton } from "./materials/MaterialsSkeletons"
import { StructureSkeleton } from "./structure/StructureSkeletons"
import { HistorySkeleton } from "./history/HistorySkeletons"
import { AtlasSkeleton } from "../atlas/AtlasSkeleton"
import { NetworkSkeleton } from "../network/NetworkSkeleton"
import { SessionsSkeleton } from "./sessions/SessionsSkeleton"
import { ArcsSkeleton } from "./arcs/ArcsSkeleton"
import { CoherenceSkeleton } from "./coherence/CoherenceSkeleton"

const Scenes = lazy(() => import("../scenes/CampaignScenes").then((m) => ({ default: m.CampaignScenes })))

const Timeline = lazy(() => import("./timeline/TimelineView").then((m) => ({ default: m.TimelineView })))

const Arcs = lazy(() => import("./arcs/ArcsView").then((m) => ({ default: m.ArcsView })))

const Coherence = lazy(() => import("./coherence/CoherenceView").then((m) => ({ default: m.CoherenceView })))

const Simulation = lazy(() => import("./coherence/SimulationPanel").then((m) => ({ default: m.SimulationPanel })))

const Materials = lazy(() => import("./materials/MaterialsView").then((m) => ({ default: m.MaterialsView })))

const Structure = lazy(() => import("./structure/StructureView").then((m) => ({ default: m.StructureView })))

const History = lazy(() => import("./history/HistoryView").then((m) => ({ default: m.HistoryView })))

const Sessions = lazy(() => import("./sessions/SessionsView").then((m) => ({ default: m.SessionsView })))

const Atlas = lazy(() => import("../atlas/AtlasPreparation").then((m) => ({ default: m.AtlasPreparation })))

const Network = lazy(() => import("../network/NetworkPreparation").then((m) => ({ default: m.NetworkPreparation })))

const AREA_TABS: Record<PreparationArea, PreparationTab> = {
    "visao-geral": "overview",
    "linha-do-tempo": "timeline",
    "arcos-e-tempo": "arcs",
    coerencia: "coherence",
    sessoes: "sessions",
    mundo: "world",
    atlas: "atlas",
    rede: "network",
    materiais: "materials",
    estruturar: "structure",
    historico: "history",
    personagens: "characters",
    npcs: "npcs",
    mapas: "maps",
    cenas: "scenes",
    biblioteca: "media",
    "mais-recursos": "more",
}
const TAB_AREAS = Object.fromEntries(Object.entries(AREA_TABS).map(([area, tab]) => [tab, area])) as Record<PreparationTab, PreparationArea>

/**
 * As abas da Preparação ficam montadas depois da primeira visita (ocultas quando inativas), preservando busca,
 * filtros, página, prévia e janelas abertas. O `IntegrationTabs` é só a barra: o painel dele recria o conteúdo a cada
 * troca, por isso fica vazio e oculto, e o conteúdo mora nos `PreparationPanel`.
 *
 * Com `navigation` (página e janela da mesa, só para o mestre) ela vira a central: ganha "Visão geral", "Linha do tempo", "Arcos e tempo", "Coerência", "Sessões", "Mundo", "Atlas", "Rede", "Materiais", "Estruturar" e "Histórico", e a posição
 * vem de fora. Numa one-shot (DND-174), e na aventura guardada dela (DND-182), a central tem barra própria: só o que leva à mesa fica em destaque e o resto abre por "Mais recursos". Sem ela (lobby e combate), continua com as abas de sempre e estado próprio.
 */
export function CampaignPreparation({
    campaign,
    paused,
    start,
    presence,
    navigation,
    request,
}: {
    campaign: Campaign
    paused?: boolean
    start?: "scenes" | "create"
    presence?: ReturnType<typeof import("../../hooks/useCampaignRealtime").useCampaignPresence>
    navigation?: PreparationNavigation
    /** Atalho do lobby: abre a aba Personagens na ação pedida. */
    request?: CharacterRequest
}) {
    const owner = campaign.me.role === "owner"
    const central = owner ? navigation : undefined
    const initial: PreparationTab = start && owner ? "scenes" : "characters"
    const [local, setLocal] = useState<PreparationTab>(initial)
    const [asked, answer] = useState(request)
    if (request !== asked) {
        answer(request)
        setLocal("characters")
    }
    // Uma aventura (DND-146) é só preparação: não tem jogadores nem história vivida.
    const adventure = campaign.kind === "adventure"
    const wanted = central ? AREA_TABS[central.location.area] : local
    const shot = central && looksOneShot(campaign) ? oneShotTab(central.location) : null
    // Só a one-shot tem "Mais recursos".
    const tab = !shot && wanted === "more" ? "overview" : adventure && (wanted === "history" || (wanted === "characters" && !central)) ? (shot ? "more" : central ? "overview" : "npcs") : wanted
    // Na one-shot várias abas usam o mesmo painel: ele responde pela aba ativa.
    const labelled = (id: PreparationTab) => (!shot || id === "overview" || id === "characters" ? id : id === "sessions" ? (isSessionTab(shot) ? shot : "script") : "more")
    const panelOf = (id: string) => (!shot ? id : id === "more" ? (shot === "more" ? tab : "more") : isSessionTab(id as OneShotTab) ? "sessions" : id)
    const [visited, setVisited] = useState<ReadonlySet<PreparationTab>>(() => new Set([tab]))
    if (!visited.has(tab)) setVisited(new Set(visited).add(tab))
    const show = (next: PreparationTab) => (central ? central.go({ area: TAB_AREAS[next], fromNetwork: false }) : setLocal(next))
    const mounted = (id: PreparationTab) => visited.has(id)
    const root = useRef<HTMLElement>(null)
    useMarkedPlace(central?.location.mark ?? null)
    usePreparationPlace(central?.location ?? null, root)
    // IDs únicos por instância: a mesa pode montar duas Preparações ao mesmo tempo (Cenas e combate, uma delas minimizada).
    const scope = "preparation-" + useId().replace(/[^a-zA-Z0-9]/g, "")
    // O IntegrationTabs gera IDs fixos (`integration-tab-{id}`) e aponta `aria-controls` para o painel interno dele (vazio e
    // oculto). Cada aba recebe o ID da instância e passa a apontar para o painel real desta instância; abas ainda não
    // visitadas não têm painel montado e ficam sem o atributo.
    useLayoutEffect(() => {
        root.current?.querySelectorAll<HTMLElement>('[role="tablist"] > [role="tab"]').forEach((el) => {
            const id = el.dataset.preparationTab ?? el.id.replace(/^integration-tab-/, "")
            el.dataset.preparationTab = id
            el.id = `${scope}-tab-${id}`
            const panel = `${scope}-panel-${panelOf(id)}`
            if (root.current?.querySelector(`[id="${panel}"]`)) el.setAttribute("aria-controls", panel)
            else el.removeAttribute("aria-controls")
        })
    })
    const content = (
        <MotionConfig reducedMotion="user">
            <section ref={root} className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-4">
                <div className="[&>div>[role=tabpanel]]:hidden">
                    {central && shot ? (
                        <IntegrationTabs<OneShotTab> tabs={[...ONE_SHOT_TABS]} label="Preparação da one-shot" active={shot} onSelect={(next) => central.go({ ...ONE_SHOT_PLACES[next], fromNetwork: false })} pendingTab={null} onConfirmDiscard={() => undefined} onCancelDiscard={() => undefined}>
                            {null}
                        </IntegrationTabs>
                    ) : (
                        <IntegrationTabs
                            tabs={[
                                ...(central
                                    ? [
                                          { id: "overview" as const, label: "Visão geral", icon: Compass },
                                          { id: "timeline" as const, label: "Linha do tempo", icon: Route },
                                          { id: "arcs" as const, label: "Arcos e tempo", icon: Hourglass },
                                          { id: "coherence" as const, label: "Coerência", icon: ScanSearch },
                                          { id: "sessions" as const, label: "Sessões", icon: ClipboardList },
                                          { id: "world" as const, label: "Mundo", icon: Globe2 },
                                          { id: "atlas" as const, label: "Atlas", icon: MapPinned },
                                          { id: "network" as const, label: "Rede", icon: Waypoints },
                                          { id: "materials" as const, label: "Materiais", icon: FileStack },
                                          { id: "structure" as const, label: "Estruturar", icon: Sparkles },
                                          ...(adventure ? [] : [{ id: "history" as const, label: "Histórico", icon: Past }]),
                                      ]
                                    : []),
                                ...(adventure && !central ? [] : [{ id: "characters" as const, label: "Personagens", icon: Users }]),
                                { id: "npcs", label: "NPCs", icon: Shield },
                                ...(owner ? [{ id: "maps" as const, label: "Mapas", icon: MapIcon }] : []),
                                ...(owner ? [{ id: "scenes" as const, label: "Cenas", icon: Layers }] : []),
                                { id: "media", label: "Biblioteca", icon: Books },
                            ]}
                            label="Preparação da campanha"
                            active={tab}
                            onSelect={show}
                            pendingTab={null}
                            onConfirmDiscard={() => undefined}
                            onCancelDiscard={() => undefined}
                        >
                            {null}
                        </IntegrationTabs>
                    )}
                </div>
                {central && shot === "more" && tab !== "more" && <BackToMore navigation={central} />}
                {central && shot && mounted("more") && (
                    <PreparationPanel scope={scope} id="more" active={tab === "more"}>
                        <MoreResources navigation={central} library={adventure} />
                    </PreparationPanel>
                )}
                {central && mounted("overview") && (
                    <PreparationPanel scope={scope} id="overview" active={tab === "overview"}>
                        <PreparationOverview campaign={campaign} navigation={central} active={tab === "overview"} />
                    </PreparationPanel>
                )}
                {central && mounted("timeline") && (
                    <PreparationPanel scope={scope} id="timeline" tab={labelled("timeline")} active={tab === "timeline"}>
                        <Suspense fallback={<TimelineSkeleton />}>
                            <Timeline campaign={campaign} navigation={central} active={tab === "timeline"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {central && mounted("arcs") && (
                    <PreparationPanel scope={scope} id="arcs" tab={labelled("arcs")} active={tab === "arcs"}>
                        <Suspense fallback={<ArcsSkeleton />}>
                            <Arcs campaign={campaign} navigation={central} active={tab === "arcs"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {central && mounted("coherence") && (
                    <PreparationPanel scope={scope} id="coherence" tab={labelled("coherence")} active={tab === "coherence"}>
                        <Suspense fallback={<CoherenceSkeleton />}>
                            <Coherence campaign={campaign} navigation={central} active={tab === "coherence"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {central?.location.simulate && (
                    <Suspense fallback={null}>
                        <Simulation key={central.location.simulate} campaign={campaign} navigation={central} subject={central.location.simulate} />
                    </Suspense>
                )}
                {central && mounted("sessions") && (
                    <PreparationPanel scope={scope} id="sessions" tab={labelled("sessions")} active={tab === "sessions"}>
                        <Suspense fallback={<SessionsSkeleton />}>
                            <Sessions campaign={campaign} navigation={central} active={tab === "sessions"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {central && mounted("world") && (
                    <PreparationPanel scope={scope} id="world" tab={labelled("world")} active={tab === "world"}>
                        <WorldView campaign={campaign} navigation={central} active={tab === "world"} />
                    </PreparationPanel>
                )}
                {central && mounted("atlas") && (
                    <PreparationPanel scope={scope} id="atlas" tab={labelled("atlas")} active={tab === "atlas"}>
                        <div className="pt-4">
                            <Suspense fallback={<AtlasSkeleton />}>
                                <Atlas campaign={campaign} navigation={central} active={tab === "atlas"} />
                            </Suspense>
                        </div>
                    </PreparationPanel>
                )}
                {central && mounted("network") && (
                    <PreparationPanel scope={scope} id="network" tab={labelled("network")} active={tab === "network"}>
                        <div className="pt-4">
                            <Suspense fallback={<NetworkSkeleton />}>
                                <Network campaign={campaign} navigation={central} active={tab === "network"} />
                            </Suspense>
                        </div>
                    </PreparationPanel>
                )}
                {central && mounted("materials") && (
                    <PreparationPanel scope={scope} id="materials" tab={labelled("materials")} active={tab === "materials"}>
                        <Suspense fallback={<MaterialsSkeleton />}>
                            <Materials campaign={campaign} navigation={central} active={tab === "materials"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {central && mounted("structure") && (
                    <PreparationPanel scope={scope} id="structure" tab={labelled("structure")} active={tab === "structure"}>
                        <Suspense fallback={<StructureSkeleton />}>
                            <Structure campaign={campaign} navigation={central} active={tab === "structure"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {central && mounted("history") && (
                    <PreparationPanel scope={scope} id="history" tab={labelled("history")} active={tab === "history"}>
                        <Suspense fallback={<HistorySkeleton />}>
                            <History campaign={campaign} navigation={central} active={tab === "history"} />
                        </Suspense>
                    </PreparationPanel>
                )}
                {mounted("characters") && (
                    <PreparationPanel scope={scope} id="characters" active={tab === "characters"}>
                        {/* Uma aventura não tem jogadores: só os personagens preparados. */}
                        {adventure ? (
                            <div className="pt-4">
                                <PregenBank campaign={campaign} paused={!!paused} active={tab === "characters"} release={() => undefined} />
                            </div>
                        ) : (
                            <CampaignCharacters campaign={campaign} paused={paused} active={tab === "characters"} request={request} />
                        )}
                    </PreparationPanel>
                )}
                {mounted("npcs") && (
                    <PreparationPanel scope={scope} id="npcs" tab={labelled("npcs")} active={tab === "npcs"}>
                        <CampaignNpcs campaign={campaign} paused={paused} active={tab === "npcs"} />
                    </PreparationPanel>
                )}
                {owner && mounted("maps") && (
                    <PreparationPanel scope={scope} id="maps" tab={labelled("maps")} active={tab === "maps"}>
                        <CampaignMaps campaign={campaign} paused={!!paused} visible={tab === "maps"} />
                    </PreparationPanel>
                )}
                {owner && mounted("scenes") && (
                    <PreparationPanel scope={scope} id="scenes" tab={labelled("scenes")} active={tab === "scenes"}>
                        <Suspense fallback={<ScenesSkeleton withToolbar />}>
                            <Scenes
                                campaign={campaign}
                                paused={!!paused}
                                create={start === "create"}
                                visible={tab === "scenes"}
                                maps={() => show("maps")}
                            />
                        </Suspense>
                    </PreparationPanel>
                )}
                {mounted("media") && (
                    <PreparationPanel scope={scope} id="media" tab={labelled("media")} active={tab === "media"}>
                        <div className="pt-4">
                            <Suspense fallback={<LibrarySkeleton withToolbar />}>
                                <Library campaign={campaign} presence={presence} visible={tab === "media"} />
                            </Suspense>
                        </div>
                    </PreparationPanel>
                )}
            </section>
        </MotionConfig>
    )
    if (!central) return content
    return (
        <PreparationNavigationProvider value={central}>
            <PreparationLinks campaignId={campaign.id}>{content}</PreparationLinks>
        </PreparationNavigationProvider>
    )
}
