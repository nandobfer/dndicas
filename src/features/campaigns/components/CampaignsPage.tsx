"use client"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { BookCopy } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { GlassSelector } from "@/components/ui/glass-selector"
import { CampaignListLayout } from "@/features/campaign-shared/components/CampaignListLayout"
import { useCampaigns } from "../hooks/useCampaigns"
import { campaignRoutes } from "../routes"
import { CopiesPanel } from "./adventures/CopyProgress"
import { CopyWizard } from "./adventures/CopyWizard"
import { CampaignCard } from "./CampaignCard"
import { CampaignDialog } from "./CampaignDialog"

type Shown = "active" | "archived" | "adventures"

export function CampaignsPage() {
    const [creating, setCreating] = useState<"blank" | "copy" | null>(null),
        [shown, setShown] = useState<Shown>("active")
    const router = useRouter(),
        query = useCampaigns()
    const data = query.data?.filter((c) => (shown === "adventures" ? c.kind === "adventure" : c.kind !== "adventure" && c.status === shown))
    return (
        <CampaignListLayout
            title="Campanhas"
            description="Campanhas de D&D em que você é mestre ou jogador."
            campaigns={{ ...query, data }}
            archived={shown === "archived"}
            create={() => setCreating("blank")}
            renderCard={(campaign, index) => <CampaignCard campaign={campaign} index={index} key={campaign.id} />}
            empty={shown === "adventures" && <EmptyState icon={BookCopy} title="Nenhuma aventura guardada" description="Na preparação de uma campanha sua, escolha “Salvar como aventura” para reaproveitá-la com outro grupo." />}
            filters={
                <div className="space-y-4">
                    <GlassSelector
                        value={shown}
                        allowDeselect={false}
                        options={[
                            { label: "Ativas", value: "active" },
                            { label: "Arquivadas", value: "archived" },
                            { label: "Aventuras", value: "adventures" },
                        ]}
                        onChange={(value) => {
                            if (typeof value === "string") setShown(value)
                        }}
                    />
                    <CopiesPanel />
                </div>
            }
        >
            {creating === "blank" && (
                <CampaignDialog
                    close={() => setCreating(null)}
                    copy={() => setCreating("copy")}
                    saved={(id) => {
                        setCreating(null)
                        router.push(campaignRoutes.detail(id))
                    }}
                />
            )}
            {creating === "copy" && <CopyWizard kind="campaign" close={() => setCreating(null)} blank={() => setCreating("blank")} />}
        </CampaignListLayout>
    )
}
