import { useEffect, useState } from "react"
import { withBasePath } from "@/lib/base-path"
import Link from "next/link"
import { ArrowLeft, Layers, Map as MapIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import type { Campaign } from "../../types"
import type { Table } from "../../scenes/schema"
import { campaignRoutes } from "../../routes"
import { presenceLabel, type useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { useCampaignResource } from "../../hooks/useCampaignTable"
import { CampaignPreparation } from "../preparation/CampaignPreparation"
import { TokenWorkspace } from "../tokens/TokenWorkspace"
import { PreparationWindow } from "./PreparationWindow"

export default function CampaignTable({
    campaign,
    presence,
    paused,
}: {
    campaign: Campaign
    presence: ReturnType<typeof useCampaignPresence>
    paused: boolean
}) {
    const table = useCampaignResource<Table>(campaign, "table"),
        owner = campaign.me.role === "owner",
        scene = table.data?.activeScene
    const [panel, open] = useState<"scenes" | "create">()
    const disconnected = paused || table.paused
    useEffect(() => {
        if (navigator.serviceWorker) {
            void navigator.serviceWorker.register(withBasePath("/campanhas/mesa-offline.js")).catch(() => {
                // A mesa online continua disponível quando o navegador bloqueia service workers.
            })
        }
    }, [])
    return (
        <section className="flex h-[calc(100dvh-6rem-var(--view-as-banner-height,0px))] min-h-80 flex-col gap-2 lg:h-[calc(100dvh-7rem-var(--view-as-banner-height,0px))]">
            <header className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-black/20 p-2 backdrop-blur-xl">
                <Button asChild variant="ghost" size="sm">
                    <Link href={campaignRoutes.detail(campaign.id)}>
                        <ArrowLeft />
                        Voltar ao lobby
                    </Link>
                </Button>
                <div className="mr-auto min-w-0">
                    <p className="truncate text-xs text-muted-foreground">{campaign.name}</p>
                    <h1 className="truncate font-semibold">Na mesa: {scene?.name ?? "—"}</h1>
                </div>
                <div aria-label="Participantes" className="flex max-w-full gap-2 overflow-auto">
                    {campaign.members.map((m) => (
                        <div key={m.id} className="flex shrink-0 items-center gap-1 text-xs">
                            <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-8" />
                            <div>
                                <p style={{ color: m.primaryColor }}>{m.name}</p>
                                {presenceLabel(presence, m.userId)}
                            </div>
                        </div>
                    ))}
                </div>
                {owner && (
                    <Button size="sm" onClick={() => open("scenes")} disabled={!!panel || !table.data}>
                        <Layers />
                        Cenas
                    </Button>
                )}
            </header>
            {disconnected && (
                <p role="status" className="text-sm text-amber-400">
                    {table.lost ? "Acesso indisponível." : "Reconectando à mesa…"}{" "}
                    <Button variant="ghost" size="sm" onClick={() => void table.refetch()}>
                        Tentar novamente
                    </Button>
                </p>
            )}
            {scene ? (
                <TokenWorkspace
                    key={`${scene.id}:${scene.imageRevision}`}
                    map={scene}
                    campaign={campaign}
                    publication={table.data?.version}
                    paused={disconnected}
                />
            ) : (
                <div className="grid flex-1 place-content-center justify-items-center gap-3 rounded-2xl border border-dashed bg-black/15 p-4 text-center">
                    <MapIcon className="size-10 text-primary" />
                    {table.data ? (
                        <>
                            <h2 className="text-xl font-semibold">{owner ? "Nenhuma cena publicada." : "Aguardando uma cena."}</h2>
                            <p className="text-muted-foreground">
                                {owner ? "Prepare uma cena para começar a aventura." : "O mestre ainda não publicou uma cena nesta mesa."}
                            </p>
                            {owner && (
                                <div className="flex gap-2">
                                    <Button disabled={!!panel || disconnected} onClick={() => open("create")}>
                                        Criar cena
                                    </Button>
                                    <Button variant="secondary" disabled={!!panel} onClick={() => open("scenes")}>
                                        Abrir cenas
                                    </Button>
                                </div>
                            )}
                        </>
                    ) : !disconnected ? (
                        "Carregando mesa…"
                    ) : null}
                </div>
            )}
            {owner && panel && !table.lost && (
                <PreparationWindow title={`Preparação · Na mesa: ${scene?.name ?? "—"}`} close={() => open(undefined)}>
                    <CampaignPreparation campaign={campaign} paused={disconnected} start={panel} />
                </PreparationWindow>
            )}
        </section>
    )
}
