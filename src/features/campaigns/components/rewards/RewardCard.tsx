"use client"

import { useState } from "react"
import { ArrowRightLeft, Gift } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { RewardActions } from "../../hooks/useCampaignRewards"
import { REWARD_TYPE_LABELS } from "../../rewards/constants"
import type { RewardDto, RewardHolderDto, RewardLineDto, RewardsDto } from "../../rewards/dto"
import { amountText, coinsText, isEmpty, listNames } from "../../rewards/rules"
import { DeliverDialog } from "./DeliverDialog"
import { TransferDialog } from "./TransferDialog"

const leftText = ({ total, remaining, type, holders }: RewardLineDto) => {
    if (!total) return "Saiu do roteiro"
    if (type === "narrative") return holders.length ? null : "Por entregar"
    if (isEmpty(remaining)) return "Entregue"
    return remaining.coins ? `${coinsText(remaining.coins)} por entregar` : `${remaining.count} de ${total.count} por entregar`
}

/** Um prêmio do roteiro: o que falta entregar e com quem está o que já foi. */
export function RewardCard({ reward, dto, actions }: { reward: RewardDto; dto: RewardsDto; actions: RewardActions }) {
    const [delivering, deliver] = useState(false)
    const [moving, move] = useState<{ line: RewardLineDto; holder: RewardHolderDto } | null>(null)
    const pending = !reward.gone && reward.lines.some((line) => line.total && (line.type === "narrative" ? dto.party.some((person) => !line.holders.some((holder) => holder.characterId === person.id)) : !isEmpty(line.remaining)))
    const planned = dto.party.filter((person) => reward.recipients.includes(person.id)).map((person) => person.name)
    return (
        <article aria-label={reward.title || "Recompensa"} data-testid="reward-card" className="space-y-2 rounded-xl border border-white/10 bg-zinc-950/60 p-3 text-sm">
            <header className="flex flex-wrap items-center gap-2">
                <h4 className="mr-auto min-w-0 break-words font-semibold text-white">{reward.title || "Recompensa"}</h4>
                {dto.canEdit && pending && (
                    <Button size="sm" disabled={actions.busy} aria-label={`Entregar ${reward.title || "recompensa"}`} onClick={() => deliver(true)}>
                        <Gift aria-hidden /> Entregar
                    </Button>
                )}
            </header>
            {reward.gone && <p className="text-xs text-amber-200">Este prêmio saiu do roteiro. O que já foi entregue continua registrado.</p>}
            {planned.length > 0 && pending && <p className="text-xs text-white/60">Pensado para {listNames(planned)}.</p>}
            <ul className="space-y-2">
                {reward.lines.map((line) => (
                    <li key={line.id} className="space-y-1">
                        <p className="flex flex-wrap items-center gap-x-2">
                            <span className="break-words text-white">{line.total ? amountText(line.name, line.total, line.type) : line.name}</span>
                            {line.type !== "treasure" && <span className="text-xs text-white/50">{REWARD_TYPE_LABELS[line.type]}</span>}
                            {leftText(line) && <span className="text-xs text-white/60">{leftText(line)}</span>}
                        </p>
                        {line.holders.length > 0 && (
                            <ul aria-label={`Com quem está ${line.name}`} className="space-y-1 border-l border-white/10 pl-3">
                                {line.holders.map((holder) => (
                                    <li key={holder.characterId} className="flex min-h-8 items-center gap-2 text-white/80">
                                        <span className="min-w-0 flex-1 break-words">
                                            {holder.name}
                                            {holder.coins ? `: ${coinsText(holder.coins)}` : holder.count > 1 ? `: ${holder.count}` : ""}
                                        </span>
                                        {dto.canEdit && (
                                            <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Transferir ${line.name} de ${holder.name}`} onClick={() => move({ line, holder })}>
                                                <ArrowRightLeft aria-hidden /> Transferir
                                            </Button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </li>
                ))}
            </ul>
            {/* A revisão nova remonta a janela: as quantidades partem sempre do saldo que está no servidor. */}
            {delivering && <DeliverDialog key={reward.revision} reward={reward} party={dto.party} actions={actions} onClose={() => deliver(false)} />}
            {moving && <TransferDialog reward={reward} line={moving.line} holder={moving.holder} party={dto.party} actions={actions} onClose={() => move(null)} />}
        </article>
    )
}
