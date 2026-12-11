"use client"

import { Terminal, TriangleAlert } from "lucide-react"
import { RarityChip } from "../campaigns/campaign-visuals"
import type { MaddoxGameStateDto } from "../../game-types"
import { masterRevertNotice, masterSeatLabel } from "../../game-view"

interface BadgeProps {
    master: MaddoxGameStateDto["master"]
    color: string
}

/** DND-28: selo "Mestre: IA de <dono> (terminal)" quando a campanha é narrada pelo terminal do dono. */
export function MasterSeatBadge({ master, color }: BadgeProps) {
    const label = masterSeatLabel(master)
    if (!label) return null
    return (
        <RarityChip color={color}>
            <Terminal className="h-3 w-3" aria-hidden />
            <span data-testid="master-seat-badge">{label}</span>
        </RarityChip>
    )
}

/** DND-28: aviso de que o terminal ficou sem responder e o Maddox do servidor assumiu a narração. */
export function MasterRevertNotice({ master }: { master: MaddoxGameStateDto["master"] }) {
    const text = masterRevertNotice(master)
    if (!text) return null
    return (
        <p className="flex items-center gap-2 text-xs text-amber-200/90" role="status" data-testid="master-revert-notice">
            <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {text}
        </p>
    )
}
