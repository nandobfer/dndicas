"use client"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { GlassSelector } from "@/components/ui/glass-selector"
import { CampaignListLayout } from "@/features/campaign-shared/components/CampaignListLayout"
import { useCampaigns } from "../hooks/useCampaigns"
import { campaignRoutes } from "../routes"
import { CampaignCard } from "./CampaignCard"
import { CampaignDialog } from "./CampaignDialog"

export function CampaignsPage() {
    const [creating, setCreating] = useState(false),
        [status, setStatus] = useState("active")
    const router = useRouter(),
        query = useCampaigns()
    return (
        <CampaignListLayout
            title="Campanhas"
            description="Campanhas de D&D em que você é mestre ou jogador."
            campaigns={{ ...query, data: query.data?.filter((c) => c.status === status) }}
            archived={status === "archived"}
            create={() => setCreating(true)}
            renderCard={(campaign, index) => <CampaignCard campaign={campaign} index={index} key={campaign.id} />}
            filters={
                <GlassSelector
                    value={status}
                    allowDeselect={false}
                    options={[
                        { label: "Ativas", value: "active" },
                        { label: "Arquivadas", value: "archived" },
                    ]}
                    onChange={(value) => {
                        if (typeof value === "string") setStatus(value)
                    }}
                />
            }
        >
            {creating && (
                <CampaignDialog
                    close={() => setCreating(false)}
                    saved={(id) => {
                        setCreating(false)
                        router.push(campaignRoutes.detail(id))
                    }}
                />
            )}
        </CampaignListLayout>
    )
}
