"use client"
import { motion, type Variants } from "framer-motion"

/** Mesmo movimento das abas da central (`tabContentVariants`), sem desmontar o conteúdo entre trocas. */
const variants: Variants = {
    hidden: { opacity: 0, x: 10 },
    shown: { opacity: 1, x: 0, transition: { duration: 0.2, ease: "easeOut" } },
}

export type PreparationTab = "characters" | "npcs" | "maps" | "scenes" | "media"

export function PreparationPanel({ id, active, children }: { id: PreparationTab; active: boolean; children: React.ReactNode }) {
    return (
        <motion.div
            role="tabpanel"
            id={`preparation-panel-${id}`}
            aria-labelledby={`integration-tab-${id}`}
            hidden={!active}
            initial="hidden"
            animate={active ? "shown" : "hidden"}
            variants={variants}
            className="min-w-0"
        >
            {children}
        </motion.div>
    )
}
