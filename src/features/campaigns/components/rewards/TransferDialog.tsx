"use client"

import { useState } from "react"
import { ArrowRightLeft, Loader2 } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { RewardActions } from "../../hooks/useCampaignRewards"
import type { RewardDto, RewardHolderDto, RewardLineDto, RewardsDto } from "../../rewards/dto"
import { coinsText, hasCoins, takeCoins } from "../../rewards/rules"
import { CoinFields } from "./CoinFields"
import { RecordOnlyDialog } from "./RecordOnlyDialog"

/** Passa o que alguém recebeu para outra pessoa, na ficha das duas. */
export function TransferDialog({ reward, line, holder, party, actions, onClose }: { reward: RewardDto; line: RewardLineDto; holder: RewardHolderDto; party: RewardsDto["party"]; actions: RewardActions; onClose: () => void }) {
    const others = party.filter((person) => person.id !== holder.characterId)
    const [to, setTo] = useState(others[0]?.id ?? "")
    const [count, setCount] = useState(holder.count)
    const [coins, setCoins] = useState(holder.coins)
    const [short, setShort] = useState(false)
    const fits = holder.coins ? hasCoins(coins) && takeCoins(holder.coins, coins) !== null : count >= 1 && count <= holder.count
    const send = async (recordOnly: boolean) => {
        const result = await actions.transfer({ blockId: reward.blockId, revision: reward.revision }, { lineId: line.id, from: holder.characterId, to, count: holder.coins ? null : count, coins: holder.coins ? coins : null, recordOnly })
        if (result === "saved") onClose()
        else setShort(result === "short")
    }
    if (short) return <RecordOnlyDialog busy={actions.busy} name={holder.name} onClose={onClose} onConfirm={() => void send(true)} />
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="md" data-testid="reward-transfer">
                <GlassModalHeader>
                    <GlassModalTitle>Transferir {line.name}</GlassModalTitle>
                    <GlassModalDescription>
                        Está com {holder.name}
                        {holder.coins ? ` (${coinsText(holder.coins)})` : holder.count > 1 ? ` (${holder.count})` : ""}.
                    </GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    {others.length ? (
                        <Select value={to} onValueChange={setTo}>
                            <SelectTrigger aria-label="Quem vai receber">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {others.map((person) => (
                                    <SelectItem key={person.id} value={person.id}>
                                        {person.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    ) : (
                        <p className="text-sm text-white/60">Não há outro personagem ativo na mesa.</p>
                    )}
                    {holder.coins ? (
                        <CoinFields label="Quanto transferir" value={coins} onChange={setCoins} />
                    ) : (
                        holder.count > 1 && (
                            <Field id="reward-transfer-count" label="Quantidade">
                                <Input id="reward-transfer-count" type="number" inputMode="numeric" min={1} max={holder.count} className="w-24" value={count} onChange={(event) => setCount(Math.trunc(Number(event.target.value)) || 0)} />
                            </Field>
                        )
                    )}
                    {!fits && <p className="text-xs text-red-300">Confira a quantidade: {holder.name} não tem tudo isso.</p>}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || !to || !fits} onClick={() => void send(false)}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <ArrowRightLeft aria-hidden />} Transferir
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
