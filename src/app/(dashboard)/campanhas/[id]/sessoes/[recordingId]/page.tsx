import { redirect } from "next/navigation"
import { pageAccessOrDenied } from "@/features/perfix/server/page-access"
import { campaignRoutes } from "@/features/campaigns/routes"
import { SessionPage } from "@/features/campaigns/components/recordings/SessionPage"
export const dynamic = "force-dynamic"
export default async function Page({ params }: { params: Promise<{ id: string; recordingId: string }> }) {
    const { id, recordingId } = await params
    if (!(await pageAccessOrDenied(campaignRoutes.recording(id, recordingId), "campaigns.play"))) redirect("/")
    return <SessionPage rid={recordingId} />
}
