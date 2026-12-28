"use client"

import { motion } from "framer-motion"
import { usePathname, useSearchParams } from "next/navigation"
import { GlassHeader } from "@/components/ui/glass-header"
import { LiquidGlassBackground } from "@/components/ui/glass-background"
import { motionConfig } from "@/lib/config/motion-configs"
import { cn } from "@/core/utils"
import { GlassFooter } from "@/components/ui/glass-footer"
import { useWarmSearchCache } from "@/core/hooks/useWarmSearchCache"
import { DiceRollerProvider } from "@/features/dice-roller/components/dice-roll-context"
import { GlobalFabGroup } from "@/features/dice-roller/components/global-fab-group"
import { OpexScopeProvider } from "@/features/opex-agent/components/OpexScopeProvider"
import { useIsOwlbearCatalogEmbed } from "@/features/owlbear/hooks/use-is-owlbear-catalog-embed"
import { isCampaignTable } from "@/features/campaign-shared/layout"
import { HeaderViewAs } from "@/features/perfix/components/view-as/HeaderViewAs"
import { ViewAsBanner } from "@/features/perfix/components/view-as/ViewAsBanner"
import { LegalAcceptanceNotice } from "@/features/legal/components/LegalAcceptanceNotice"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    useWarmSearchCache()
    const isOwlbearCatalogEmbed = useIsOwlbearCatalogEmbed()
    const pathname = usePathname()
    const searchParams = useSearchParams()
    const showSiteNavigation = !isOwlbearCatalogEmbed && !isCampaignTable(pathname, searchParams?.get("mesa"))

    return (
        <OpexScopeProvider>
        <DiceRollerProvider>
        {/* `overflow-clip` (não `hidden`): recorta igual, mas não vira contêiner de rolagem — senão nenhum `sticky` das páginas gruda. */}
        <div className={cn("relative flex min-h-dvh w-full bg-background overflow-clip", !isOwlbearCatalogEmbed && "safe-frame")}>
            {/* Liquid Glass Background */}
            <LiquidGlassBackground />

            {showSiteNavigation && <GlassHeader actions={<HeaderViewAs />} />}

            {/*
              Conteúdo em largura toda. Abaixo do header fixo vai só a compensação exata da altura dele (`pt-16`);
              o padding do <main> é o mesmo nos quatro lados, então o topo fica igual ao lateral. Nada mais entra
              no fluxo acima do conteúdo (a faixa da simulação "Visualizar como" só aparece enquanto simula).
            */}
            <div className={cn("relative z-10 flex flex-1 flex-col min-w-0", showSiteNavigation && "pt-16 [--site-header-height:4rem] [--site-header-bottom:calc(var(--safe-top)_+_4rem)]")}>
                <div data-global-notices>
                    <ViewAsBanner />
                    {!isOwlbearCatalogEmbed && <LegalAcceptanceNotice />}
                </div>
                {/* Page Content */}
                <motion.main
                    data-dashboard-content
                    className="flex flex-1 flex-col gap-4 p-4 lg:gap-6 lg:p-6"
                    // Só esmaece: um deslocamento vertical na entrada desalinha o topo com o lateral enquanto anima.
                    variants={motionConfig.variants.fade}
                    initial="initial"
                    animate="animate"
                    transition={motionConfig.transitions.normal}
                >
                    {children}
                </motion.main>

                {showSiteNavigation && <GlassFooter />}
            </div>

            <GlobalFabGroup />
        </div>
        </DiceRollerProvider>
        </OpexScopeProvider>
    )
}
