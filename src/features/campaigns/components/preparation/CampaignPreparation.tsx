"use client"
import { useId, useLayoutEffect, useRef, useState, lazy, Suspense } from "react"
import { MotionConfig } from "framer-motion"
import { Layers, Users, Shield, Map as MapIcon } from "lucide-react"
import { CampaignMaps } from "../maps/CampaignMaps"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import type { Campaign } from "../../types"
import { CampaignCharacters } from "./CampaignCharacters"
import { CampaignNpcs } from "./CampaignNpcs"
import { Library } from "../media/ImageSourcePicker"
import { Library as Books } from "lucide-react"
import { PreparationPanel, type PreparationTab } from "./PreparationPanel"
import { LibrarySkeleton, ScenesSkeleton } from "./PreparationSkeletons"

const Scenes = lazy(() => import("../scenes/CampaignScenes").then((m) => ({ default: m.CampaignScenes })))

/**
 * As cinco abas da Preparação ficam montadas depois da primeira visita (ocultas quando inativas), preservando busca,
 * filtros, página, prévia e janelas abertas. O `IntegrationTabs` é só a barra: o painel dele recria o conteúdo a cada
 * troca, por isso fica vazio e oculto, e o conteúdo mora nos `PreparationPanel`.
 */
export function CampaignPreparation({
    campaign,
    paused,
    start,
    presence,
}: {
    campaign: Campaign
    paused?: boolean
    start?: "scenes" | "create"
    presence?: ReturnType<typeof import("../../hooks/useCampaignRealtime").useCampaignPresence>
}) {
    const owner = campaign.me.role === "owner"
    const initial: PreparationTab = start && owner ? "scenes" : "characters"
    const [tab, setTab] = useState<PreparationTab>(initial)
    const [visited, setVisited] = useState<ReadonlySet<PreparationTab>>(() => new Set([initial]))
    function show(next: PreparationTab) {
        setTab(next)
        setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)))
    }
    const mounted = (id: PreparationTab) => visited.has(id)
    const root = useRef<HTMLElement>(null)
    // IDs únicos por instância: a mesa pode montar duas Preparações ao mesmo tempo (Cenas e combate, uma delas minimizada).
    const scope = "preparation-" + useId().replace(/[^a-zA-Z0-9]/g, "")
    // O IntegrationTabs gera IDs fixos (`integration-tab-{id}`) e aponta `aria-controls` para o painel interno dele (vazio e
    // oculto). Cada aba recebe o ID da instância e passa a apontar para o painel real desta instância; abas ainda não
    // visitadas não têm painel montado e ficam sem o atributo.
    useLayoutEffect(() => {
        root.current?.querySelectorAll<HTMLElement>('[role="tablist"] > [role="tab"]').forEach((el) => {
            const id = el.dataset.preparationTab ?? el.id.replace(/^integration-tab-/, "")
            el.dataset.preparationTab = id
            el.id = `${scope}-tab-${id}`
            const panel = `${scope}-panel-${id}`
            if (root.current?.querySelector(`[id="${panel}"]`)) el.setAttribute("aria-controls", panel)
            else el.removeAttribute("aria-controls")
        })
    })
    return (
        <MotionConfig reducedMotion="user">
            <section ref={root} className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-4">
                <div className="[&>div>[role=tabpanel]]:hidden">
                    <IntegrationTabs
                        tabs={[
                            { id: "characters", label: "Personagens", icon: Users },
                            { id: "npcs", label: "NPCs", icon: Shield },
                            ...(owner ? [{ id: "maps" as const, label: "Mapas", icon: MapIcon }] : []),
                            ...(owner ? [{ id: "scenes" as const, label: "Cenas", icon: Layers }] : []),
                            { id: "media", label: "Biblioteca", icon: Books },
                        ]}
                        label="Preparação da campanha"
                        active={tab}
                        onSelect={show}
                        pendingTab={null}
                        onConfirmDiscard={() => undefined}
                        onCancelDiscard={() => undefined}
                    >
                        {null}
                    </IntegrationTabs>
                </div>
                {mounted("characters") && (
                    <PreparationPanel scope={scope} id="characters" active={tab === "characters"}>
                        <CampaignCharacters campaign={campaign} paused={paused} active={tab === "characters"} />
                    </PreparationPanel>
                )}
                {mounted("npcs") && (
                    <PreparationPanel scope={scope} id="npcs" active={tab === "npcs"}>
                        <CampaignNpcs campaign={campaign} paused={paused} active={tab === "npcs"} />
                    </PreparationPanel>
                )}
                {owner && mounted("maps") && (
                    <PreparationPanel scope={scope} id="maps" active={tab === "maps"}>
                        <CampaignMaps campaign={campaign} paused={!!paused} visible={tab === "maps"} />
                    </PreparationPanel>
                )}
                {owner && mounted("scenes") && (
                    <PreparationPanel scope={scope} id="scenes" active={tab === "scenes"}>
                        <Suspense fallback={<ScenesSkeleton withToolbar />}>
                            <Scenes
                                campaign={campaign}
                                paused={!!paused}
                                create={start === "create"}
                                visible={tab === "scenes"}
                                maps={() => show("maps")}
                            />
                        </Suspense>
                    </PreparationPanel>
                )}
                {mounted("media") && (
                    <PreparationPanel scope={scope} id="media" active={tab === "media"}>
                        <div className="pt-4">
                            <Suspense fallback={<LibrarySkeleton withToolbar />}>
                                <Library campaign={campaign} presence={presence} visible={tab === "media"} />
                            </Suspense>
                        </div>
                    </PreparationPanel>
                )}
            </section>
        </MotionConfig>
    )
}
