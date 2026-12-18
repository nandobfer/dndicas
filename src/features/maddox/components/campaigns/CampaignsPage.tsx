"use client"

import { maddoxRoutes } from "@/features/maddox/routes"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { CampaignListLayout } from "@/features/campaign-shared/components/CampaignListLayout"
import { useAuth } from "@/core/hooks/useAuth"
import { useMaddoxCampaigns, useMaddoxCampaignsRealtime } from "../../hooks/useMaddoxCampaigns"
import { CampaignCard } from "./CampaignCard"
import { CreateCampaignDialog } from "./CreateCampaignDialog"

/** `/campanhas-maddox`: campanhas em que o usuário é dono ou participante, uma por linha. */
export function CampaignsPage() {
    const router = useRouter()
    const { userId } = useAuth()
    const [creating, setCreating] = useState(false)
    const campaigns = useMaddoxCampaigns()
    useMaddoxCampaignsRealtime(userId)

    return (
        <CampaignListLayout
            title="Campanhas Maddox"
            description="Campanhas narradas pelo Maddox em que você é dono ou participa."
            campaigns={campaigns}
            create={() => setCreating(true)}
            renderCard={(campaign, index) => <CampaignCard key={campaign.id} campaign={campaign} index={index} />}
        >
            <CreateCampaignDialog
                open={creating}
                onOpenChange={setCreating}
                onCreated={(campaign) => {
                    setCreating(false)
                    router.push(maddoxRoutes.interview(campaign.id, "cenario"))
                }}
            />
        </CampaignListLayout>
    )
}
