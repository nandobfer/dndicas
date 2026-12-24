"use client"

import type { LucideIcon } from "lucide-react"
import { Check, Eye, EyeOff, RotateCcw, UserMinus, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { NOTES, PRESENCE_LABELS, REASONS, SITUATION_LABELS, type Situation } from "../../../../cast/distribution/constants"
import type { DistributionSceneDto, OccurrenceDto } from "../../../../cast/distribution/dto"
import type { OccurrenceEdit } from "../../../../cast/distribution/schema"
import { rowActions, type RowAction } from "../../../../cast/distribution/view"
import type { DistributionActions } from "../../../../hooks/useCastDistribution"
import { Portrait } from "../CastCard"

const COLORS: Record<Situation, string> = {
    placed: rarityColors.uncommon,
    present: rarityColors.uncommon,
    out: rarityColors.common,
    ambience: rarityColors.common,
    "waiting-map": rarityColors.rare,
    "waiting-sheet": rarityColors.rare,
    review: rarityColors.legendary,
}
const ACTIONS: Record<RowAction, { label: string; Icon: LucideIcon }> = {
    in: { label: "Incluir", Icon: UserPlus },
    out: { label: "Deixar fora", Icon: UserMinus },
    hide: { label: "Ocultar", Icon: EyeOff },
    show: { label: "Deixar visível", Icon: Eye },
    auto: { label: "Voltar ao automático", Icon: RotateCcw },
}
const editOf = (action: RowAction, key: string): OccurrenceEdit => (action === "hide" || action === "show" ? { type: "hide", key, hidden: action === "hide" } : { type: action, key })

interface Props {
    row: OccurrenceDto
    scene: DistributionSceneDto | null
    /** Cena do roteiro, quando o mapa serve a mais de uma. */
    place: string | null
    editable: boolean
    disabled: boolean
    actions: DistributionActions
}

export function OccurrenceRow({ row, scene, place, editable, disabled, actions }: Props) {
    const { proposal, token } = row
    return (
        <li data-testid="occurrence" className="flex flex-wrap items-start gap-3 rounded-xl border border-white/10 p-2.5 text-sm">
            <Portrait src={row.image} name={row.name} className="size-10" />
            <div className="min-w-0 flex-1 basis-44 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-semibold text-white">{row.name}</span>
                    <RarityChip color={COLORS[row.situation]}>{SITUATION_LABELS[row.situation]}</RarityChip>
                    {token && <span className="text-xs text-white/60">{token.live ? "Publicado" : token.hidden ? "Oculto" : "Visível ao publicar"}</span>}
                </div>
                {place && <p className="text-xs text-white/60">{place}</p>}
                {row.reason && <p className="text-xs text-white/75">{REASONS[row.reason]}</p>}
                {row.notes.map((note) => (
                    <p key={note} className="text-xs text-white/60">
                        {NOTES[note]}
                    </p>
                ))}
                {proposal && (
                    <p className="break-words text-xs text-white/60">
                        IA: {PRESENCE_LABELS[proposal.presence]}
                        {proposal.reason && `. ${proposal.reason}`}
                    </p>
                )}
            </div>
            {editable && (
                <div className="flex flex-wrap gap-1">
                    {rowActions(row, scene).map((action) => {
                        const { label, Icon } = action === "in" && row.reason === "unsure" ? { label: "Manter em cena", Icon: Check } : ACTIONS[action]
                        return (
                            <Button key={action} size="sm" variant="ghost" className="px-2" disabled={disabled} aria-label={`${label}: ${row.name}`} onClick={() => void actions.edit(editOf(action, row.key))}>
                                <Icon aria-hidden /> {label}
                            </Button>
                        )
                    })}
                </div>
            )}
        </li>
    )
}
