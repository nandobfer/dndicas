import { CampaignScope } from "@/features/campaigns/components/call/CampaignCallProvider"
export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
    return <CampaignScope id={(await params).id.toLowerCase()}>{children}</CampaignScope>
}
