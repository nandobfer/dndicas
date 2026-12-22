"use client"

import type { ReactNode } from "react"
import { motion } from "framer-motion"
import { AlertTriangle, Flag } from "lucide-react"
import { hasStateFields, StateCard, useStateItemVariants } from "@/features/campaign-shared/journal/StateCard"
import { rarityColors } from "@/lib/config/colors"
import { MADDOX_QUEST_STATUS_DEFS } from "../../constants"
import type { MaddoxJournalStateDto, MaddoxJournalSummaryDto } from "../../journal-types"
import { RarityChip } from "../campaigns/campaign-visuals"

/** Há situação registrada: algum campo público preenchido ou o turno da última atualização. */
export function hasJournalState(state: MaddoxJournalStateDto | null | undefined): boolean {
    if (!state) return false
    return state.updatedTurn !== null || hasStateFields(state)
}

interface Props {
    summary: MaddoxJournalSummaryDto
    color: string
    /** Corta o conteúdo longo com o "ver mais" animado (página da campanha). */
    collapsible?: boolean
    /** Rodapé opcional (ex.: link para o cenário completo). */
    footer?: ReactNode
    className?: string
}

/** Situação atual da história (o checkpoint do Maddox, sem segredos) e as missões ativas — no Diário e na página da campanha. */
export function JournalStateCard({ summary, color, collapsible = false, footer, className }: Props) {
    const itemVariants = useStateItemVariants()
    return (
        <StateCard
            state={summary.state}
            color={color}
            emptyText="O Maddox ainda não registrou a situação atual."
            badge={summary.state.updatedTurn !== null ? <RarityChip color={color}>atualizada no turno {summary.state.updatedTurn}</RarityChip> : null}
            collapsible={collapsible}
            footer={footer}
            className={className}
            extra={
                <>
                    {summary.memoriesUnavailable && (
                        <motion.p variants={itemVariants} className="flex items-start gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm text-white/80" role="status" data-testid="journal-memories-unavailable">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-400" aria-hidden /> As anotações da campanha (missões, locais e eventos) estão indisponíveis no momento. Tente de novo em instantes.
                        </motion.p>
                    )}
                    {summary.activeQuests.length > 0 && (
                        <motion.div variants={itemVariants} className="space-y-2 border-t border-white/10 pt-3">
                            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">
                                <Flag className="h-3.5 w-3.5" style={{ color: rarityColors[MADDOX_QUEST_STATUS_DEFS.ativa.rarity] }} aria-hidden /> Missões ativas
                            </p>
                            <ul className="flex flex-wrap gap-1.5" aria-label="Missões ativas">
                                {summary.activeQuests.map((quest) => (
                                    <li key={quest.id}>
                                        <RarityChip color={rarityColors[MADDOX_QUEST_STATUS_DEFS.ativa.rarity]} className="px-2.5 py-1 text-xs">
                                            <Flag className="h-3 w-3" aria-hidden /> {quest.title}
                                        </RarityChip>
                                    </li>
                                ))}
                            </ul>
                        </motion.div>
                    )}
                </>
            }
        />
    )
}
