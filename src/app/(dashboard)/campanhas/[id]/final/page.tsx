import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { pageAccessOrDenied } from "@/features/perfix/server/page-access"
import { campaignRoutes } from "@/features/campaigns/routes"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { ConclusionPage } from "@/features/campaigns/components/conclusion/ConclusionPage"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Final da história | Campanhas" }

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    if (!(await pageAccessOrDenied(campaignRoutes.conclusion(id), CAMPAIGNS_PLAY_PERMISSION))) redirect("/")
    return <ConclusionPage campaignId={id.toLowerCase()} />
}
