import { getDiceCriticalState } from "@/features/dice-roller/critical-state"
import { DICE_MODE_LABELS } from "@/features/dice-roller/dice-breakdown"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import { colors } from "@/lib/config/colors"

export function resultPresentation(result: DiceRollResponse, rolling: boolean) {
    const { mode } = result
    const critical = rolling ? null : getDiceCriticalState(result)
    const modeColor = mode === "advantage" ? colors.rarity.uncommon : mode === "disadvantage" ? colors.rarity.artifact : null
    return {
        critical,
        modeColor,
        modeLabel: mode === "normal" ? null : DICE_MODE_LABELS[mode],
        pair: !rolling && result.selectedD20?.discarded !== undefined ? result.selectedD20 : null,
    }
}
