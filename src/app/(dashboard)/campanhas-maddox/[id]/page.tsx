import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { pageAccessOrDenied } from "@/features/perfix/server/page-access"
import { maddoxRoutes } from "@/features/maddox/routes"
import { MADDOX_PLAY_PERMISSION } from "@/features/maddox/constants"
import { CampaignPage } from "@/features/maddox/components/campaigns/CampaignPage"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Campanha | Campanhas Maddox" }

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    if (!(await pageAccessOrDenied(maddoxRoutes.detail(id), MADDOX_PLAY_PERMISSION))) redirect("/")
    return <CampaignPage campaignId={id} />
}
