import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { pageAccessOrDenied } from "@/features/perfix/server/page-access"
import { campaignRoutes } from "@/features/campaigns/routes"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Campanha | Campanhas" }

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ mesa?: string }> }) {
    const { id } = await params
    const table = (await searchParams)?.mesa === "1"
    if (!(await pageAccessOrDenied(table ? campaignRoutes.table(id) : campaignRoutes.detail(id), CAMPAIGNS_PLAY_PERMISSION))) redirect("/")
    return <CampaignPage campaignId={id} table={table} />
}
