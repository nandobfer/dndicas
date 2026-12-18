import type { Metadata } from "next"
import { pageAccess } from "@/features/perfix/server/page-access"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Campanha | Campanhas" }

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
    await pageAccess(CAMPAIGNS_PLAY_PERMISSION)
    const { id } = await params
    return <CampaignPage campaignId={id} />
}
