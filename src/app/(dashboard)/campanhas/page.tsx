import type { Metadata } from "next"
import { pageAccess } from "@/features/perfix/server/page-access"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { CampaignsPage } from "@/features/campaigns/components/CampaignsPage"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Campanhas | D&D", description: "Campanhas de D&D com mestre humano." }

export default async function Page() {
    await pageAccess(CAMPAIGNS_PLAY_PERMISSION)
    return <CampaignsPage />
}
