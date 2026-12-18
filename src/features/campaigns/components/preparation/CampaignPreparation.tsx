"use client"
import { useState } from "react"
import { Users, Shield } from "lucide-react"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import type { Campaign } from "../../types"
import { CampaignCharacters } from "./CampaignCharacters"
import { CampaignNpcs } from "./CampaignNpcs"

export function CampaignPreparation({ campaign, paused }: { campaign: Campaign; paused?: boolean }) {
    const [tab, setTab] = useState<"characters" | "npcs">("characters")
    return (
        <section className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-4">
            <IntegrationTabs
                tabs={[
                    { id: "characters", label: "Personagens", icon: Users },
                    { id: "npcs", label: "NPCs", icon: Shield },
                ]}
                label="Preparação da campanha"
                active={tab}
                onSelect={setTab}
                pendingTab={null}
                onConfirmDiscard={() => undefined}
                onCancelDiscard={() => undefined}
            >
                {tab === "characters" ? <CampaignCharacters campaign={campaign} paused={paused} /> : <CampaignNpcs campaign={campaign} paused={paused} />}
            </IntegrationTabs>
        </section>
    )
}
