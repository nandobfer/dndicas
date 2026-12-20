"use client"
import { useState, lazy, Suspense } from "react"
import { Layers, Users, Shield, Map as MapIcon } from "lucide-react"
import { CampaignMaps } from "../maps/CampaignMaps"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import type { Campaign } from "../../types"
import { CampaignCharacters } from "./CampaignCharacters"
import { CampaignNpcs } from "./CampaignNpcs"
import { Library } from "../media/ImageSourcePicker"
import { Library as Books } from "lucide-react"

const Scenes = lazy(() => import("../scenes/CampaignScenes").then((m) => ({ default: m.CampaignScenes })))
export function CampaignPreparation({
    campaign,
    paused,
    start,
    presence,
}: {
    campaign: Campaign
    paused?: boolean
    start?: "scenes" | "create"
    presence?: ReturnType<typeof import("../../hooks/useCampaignRealtime").useCampaignPresence>
}) {
    const [tab, setTab] = useState<"characters" | "npcs" | "maps" | "scenes" | "media">(start ? "scenes" : "characters")
    const [scenes, visitScenes] = useState(!!start)
    const [visited, setVisited] = useState(false)
    const owner = campaign.me.role === "owner"
    return (
        <section className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-4">
            <IntegrationTabs
                tabs={[
                    { id: "characters", label: "Personagens", icon: Users },
                    { id: "npcs", label: "NPCs", icon: Shield },
                    ...(owner ? [{ id: "maps" as const, label: "Mapas", icon: MapIcon }] : []),
                    ...(owner ? [{ id: "scenes" as const, label: "Cenas", icon: Layers }] : []),
                    { id: "media", label: "Biblioteca", icon: Books },
                ]}
                label="Preparação da campanha"
                active={tab}
                onSelect={(next) => {
                    setTab(next)
                    if (next === "maps") setVisited(true)
                    if (next === "scenes") visitScenes(true)
                }}
                pendingTab={null}
                onConfirmDiscard={() => undefined}
                onCancelDiscard={() => undefined}
            >
                {tab === "characters" ? (
                    <CampaignCharacters campaign={campaign} paused={paused} />
                ) : tab === "npcs" ? (
                    <CampaignNpcs campaign={campaign} paused={paused} />
                ) : tab === "media" ? (
                    <Suspense fallback="Carregando biblioteca…">
                        <Library campaign={campaign} presence={presence} />
                    </Suspense>
                ) : null}
            </IntegrationTabs>
            {owner && visited && <CampaignMaps campaign={campaign} paused={!!paused} visible={tab === "maps"} />}
            {owner && scenes && (
                <Suspense fallback="Carregando cenas…">
                    <Scenes
                        campaign={campaign}
                        paused={!!paused}
                        create={start === "create"}
                        visible={tab === "scenes"}
                        maps={() => {
                            setVisited(true)
                            setTab("maps")
                        }}
                    />
                </Suspense>
            )}
        </section>
    )
}
