"use client"
import { useState } from "react"
import { Users, Shield, Map as MapIcon } from "lucide-react"
import { CampaignMaps } from "../maps/CampaignMaps"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import type { Campaign } from "../../types"
import { CampaignCharacters } from "./CampaignCharacters"
import { CampaignNpcs } from "./CampaignNpcs"

export function CampaignPreparation({ campaign, paused }: { campaign: Campaign; paused?: boolean }) {
    const [tab, setTab] = useState<"characters" | "npcs" | "maps">("characters")
    const [visited, setVisited] = useState(false)
    const owner = campaign.me.role === "owner"
    return (
        <section className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-4">
            <IntegrationTabs
                tabs={[
                    { id: "characters", label: "Personagens", icon: Users },
                    { id: "npcs", label: "NPCs", icon: Shield },
                    ...(owner ? [{ id: "maps" as const, label: "Mapas", icon: MapIcon }] : []),
                ]}
                label="Preparação da campanha"
                active={tab}
                onSelect={(next) => {
                    setTab(next)
                    if (next === "maps") setVisited(true)
                }}
                pendingTab={null}
                onConfirmDiscard={() => undefined}
                onCancelDiscard={() => undefined}
            >
                {tab === "characters" ? (
                    <CampaignCharacters campaign={campaign} paused={paused} />
                ) : tab === "npcs" ? (
                    <CampaignNpcs campaign={campaign} paused={paused} />
                ) : null}
            </IntegrationTabs>
            {owner && visited && <CampaignMaps campaign={campaign} paused={!!paused} visible={tab === "maps"} />}
        </section>
    )
}
