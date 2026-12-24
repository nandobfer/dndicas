"use client"

import { useState } from "react"
import { Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { RewardActions } from "../../hooks/useCampaignRewards"
import { REWARD_MOVE_LABELS } from "../../rewards/constants"
import type { RewardMoveDto, RewardsDto } from "../../rewards/dto"
import { amountText, listNames } from "../../rewards/rules"
import { shortDate } from "../preparation/materials/materials-ui"
import { RecordOnlyDialog } from "./RecordOnlyDialog"

const changeText = ({ name, type, from, to, count, coins }: RewardMoveDto["changes"][number]) => {
    const what = amountText(name, { count, coins }, type)
    if (from && to) return `${what}: de ${from} para ${to}`
    return to ? `${what} para ${to}` : `${what} voltou de ${from}`
}

const undoText = ({ changes }: RewardMoveDto) => {
    const left = [...new Set(changes.flatMap((change) => (change.from && change.fromLeft ? [change.from] : [])))]
    const back = "O que foi para a ficha sai dela, e o prêmio volta a ficar como estava antes."
    return left.length ? `${back} ${listNames(left)} não está mais na mesa: o prêmio volta para a ficha de antes, e você ainda pode transferi-lo.` : back
}

/** Tudo o que mudou de mãos nesta sessão. Desfazer é outro registro: nada some do histórico. */
export function RewardHistory({ dto, actions }: { dto: RewardsDto; actions: RewardActions }) {
    const [undoing, undo] = useState<{ move: RewardMoveDto; short: boolean } | null>(null)
    if (!dto.moves.length) return <p className="text-sm text-white/60">Nada foi entregue nesta sessão.</p>
    const confirm = async (move: RewardMoveDto, recordOnly: boolean) => {
        const revision = dto.rewards.find((reward) => reward.blockId === move.blockId)?.revision ?? 0
        const result = await actions.undo({ blockId: move.blockId, revision }, move.id, recordOnly)
        undo(result === "short" ? { move, short: true } : null)
    }
    return (
        <>
            <ol aria-label="Histórico das entregas" className="space-y-2">
                {dto.moves.map((move) => (
                    <li key={move.id} className="flex items-start gap-2 border-b border-white/10 pb-2 text-sm last:border-0 last:pb-0">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-xs text-white/60">
                                {REWARD_MOVE_LABELS[move.kind]} · {move.title || "Recompensa"} · {shortDate(new Date(move.at).toISOString())}
                                {move.recordOnly && " · só o registro"}
                                {move.settled && move.kind !== "undo" && " · desfeita"}
                            </p>
                            {move.changes.map((change, i) => (
                                <p key={i} className="break-words text-white/80">
                                    {changeText(change)}
                                </p>
                            ))}
                        </div>
                        {dto.canEdit && !move.settled && (
                            <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Desfazer ${REWARD_MOVE_LABELS[move.kind].toLowerCase()} de ${move.title || "recompensa"}`} onClick={() => undo({ move, short: false })}>
                                <Undo2 aria-hidden /> Desfazer
                            </Button>
                        )}
                    </li>
                ))}
            </ol>
            {undoing?.short ? (
                <RecordOnlyDialog busy={actions.busy} name={null} onClose={() => undo(null)} onConfirm={() => void confirm(undoing.move, true)} />
            ) : (
                undoing && (
                    <ConfirmDialog
                        open
                        onOpenChange={(open) => !open && undo(null)}
                        title={undoing.move.kind === "transfer" ? "Desfazer a transferência?" : "Desfazer a entrega?"}
                        description={undoText(undoing.move)}
                        items={undoing.move.changes.map(changeText)}
                        confirmLabel="Desfazer"
                        pending={actions.busy}
                        onConfirm={() => void confirm(undoing.move, false)}
                    />
                )
            )}
        </>
    )
}
