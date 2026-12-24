"use client"

import { useId } from "react"
import { Input } from "@/components/ui/opex/input"
import { COIN_LABELS, COIN_NAMES, COINS, type Coins } from "../../rewards/constants"
import { clampCoins, noCoins } from "../../rewards/rules"

/** As cinco moedas da ficha, sem trocar uma pela outra. */
export function CoinFields({ label, value, disabled, onChange }: { label: string; value: Coins | null; disabled?: boolean; onChange: (coins: Coins) => void }) {
    const id = useId()
    const coins = value ?? noCoins()
    return (
        <fieldset disabled={disabled} className="space-y-1.5">
            <legend className="text-xs font-semibold text-white/80">{label}</legend>
            <div className="flex flex-wrap gap-2">
                {COINS.map((coin) => (
                    <div key={coin} className="w-20 space-y-0.5">
                        <label htmlFor={`${id}-${coin}`} className="block text-[11px] text-white/60" title={COIN_NAMES[coin]}>
                            {COIN_LABELS[coin]}
                        </label>
                        <Input id={`${id}-${coin}`} type="number" inputMode="numeric" min={0} aria-label={`${label}: ${COIN_NAMES[coin].toLowerCase()}`} value={coins[coin] || ""} placeholder="0" onChange={(event) => onChange({ ...coins, [coin]: clampCoins(Number(event.target.value)) })} />
                    </div>
                ))}
            </div>
        </fieldset>
    )
}
