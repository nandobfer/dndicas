"use client"
import { motion, type Variants } from "framer-motion"

/** Mesmo movimento das abas da central (`tabContentVariants`), sem desmontar o conteúdo entre trocas. */
const variants: Variants = {
    hidden: { opacity: 0, x: 10 },
    shown: { opacity: 1, x: 0, transition: { duration: 0.2, ease: "easeOut" } },
}

export type PreparationTab = "overview" | "timeline" | "arcs" | "coherence" | "sessions" | "world" | "atlas" | "network" | "materials" | "structure" | "history" | "characters" | "npcs" | "maps" | "scenes" | "media" | "more"

/** `scope` é o prefixo de IDs da instância de `CampaignPreparation`; a aba correspondente é `{scope}-tab-{id}`, ou `tab` quando várias abas usam o mesmo painel. */
export function PreparationPanel({
    scope,
    id,
    active,
    tab = id,
    children,
}: {
    scope: string
    id: PreparationTab
    active: boolean
    tab?: string
    children: React.ReactNode
}) {
    return (
        <motion.div
            role="tabpanel"
            id={`${scope}-panel-${id}`}
            data-preparation-panel={id}
            aria-labelledby={`${scope}-tab-${tab}`}
            hidden={!active}
            initial="hidden"
            animate={active ? "shown" : "hidden"}
            variants={variants}
            className="min-w-0 outline-none"
        >
            {children}
        </motion.div>
    )
}
