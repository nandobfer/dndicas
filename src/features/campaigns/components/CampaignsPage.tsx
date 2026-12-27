"use client"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { BookCopy, Swords } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { GlassSelector } from "@/components/ui/glass-selector"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { CampaignListLayout } from "@/features/campaign-shared/components/CampaignListLayout"
import { CAMPAIGN_FORMATS, type CampaignFormat } from "../format/constants"
import { noChoice, type FormatChoice } from "../format/view"
import { useCampaigns } from "../hooks/useCampaigns"
import { campaignRoutes } from "../routes"
import { CopiesPanel } from "./adventures/CopyProgress"
import { CopyWizard } from "./adventures/CopyWizard"
import { CampaignCard } from "./CampaignCard"
import { CampaignDialog } from "./CampaignDialog"

type Shown = "active" | "archived" | "adventures"
const FILTER_LABELS: Record<CampaignFormat, string> = { campaign: "Campanhas", one_shot: "One-shots" }
type ShownFormat = CampaignFormat | "all"
const FORMAT_FILTERS: { value: ShownFormat; label: string }[] = [{ value: "all", label: "Todos" }, ...CAMPAIGN_FORMATS.map((value) => ({ value, label: FILTER_LABELS[value] }))]

export function CampaignsPage() {
    const [creating, setCreating] = useState<"blank" | "copy" | null>(null),
        [shown, setShown] = useState<Shown>("active"),
        [format, setFormat] = useState<ShownFormat>("all")
    /** O formato e o previsto, com o que o mestre mudou neles, acompanham a troca entre começar do zero e usar uma aventura. */
    const [choice, setChoice] = useState<FormatChoice>(noChoice)
    const start = (mode: "blank" | "copy", { draft, touched } = noChoice()) => {
        // A duração pela metade fica no campo que saiu da tela.
        setChoice({ draft: { ...draft, pending: false }, touched })
        setCreating(mode)
    }
    const router = useRouter(),
        query = useCampaigns()
    const inTab = query.data?.filter((c) => (shown === "adventures" ? c.kind === "adventure" : c.kind !== "adventure" && c.status === shown))
    const data = shown === "adventures" || format === "all" ? inTab : inTab?.filter((c) => (c.format ?? "campaign") === format)
    /** Vazia só por causa do filtro. */
    const filtered = !!inTab?.length && !data?.length
    return (
        <CampaignListLayout
            title="Campanhas"
            description="Campanhas de D&D em que você é mestre ou jogador."
            campaigns={{ ...query, data }}
            archived={shown === "archived"}
            create={() => start("blank")}
            renderCard={(campaign, index) => <CampaignCard campaign={campaign} index={index} key={campaign.id} />}
            empty={
                shown === "adventures" ? (
                    <EmptyState icon={BookCopy} title="Nenhuma aventura guardada" description="Na preparação de uma campanha sua, escolha “Salvar como aventura” para reaproveitá-la com outro grupo." />
                ) : (
                    filtered && <EmptyState icon={Swords} title={format === "one_shot" ? "Nenhuma one-shot por aqui" : "Nenhuma campanha longa por aqui"} description="Há outras nesta lista, em outro formato." actionLabel="Ver todos os formatos" onAction={() => setFormat("all")} />
                )
            }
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
                    {shown !== "adventures" && <OptionTabs aria-label="Formato" className="sm:max-w-sm" options={FORMAT_FILTERS} value={format} onChange={setFormat} />}
                    <CopiesPanel />
                </div>
            }
        >
            {creating === "blank" && (
                <CampaignDialog
                    close={() => setCreating(null)}
                    start={choice}
                    copy={(from) => start("copy", from)}
                    saved={(id) => {
                        setCreating(null)
                        router.push(campaignRoutes.detail(id))
                    }}
                />
            )}
            {creating === "copy" && <CopyWizard kind="campaign" start={choice} close={() => setCreating(null)} blank={(from) => start("blank", from)} />}
        </CampaignListLayout>
    )
}
