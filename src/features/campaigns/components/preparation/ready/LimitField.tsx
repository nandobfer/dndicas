"use client"

import { useId } from "react"
import { Input } from "@/components/ui/opex/input"
import { READY_LIMITS } from "../../../ready/constants"
import { SwitchRow } from "../../window"

/** Teto digitado, com vírgula ou ponto. Nulo: não é um valor aceito. */
export function parseLimit(text: string): number | null {
    const usd = Number(text.trim().replace(",", "."))
    return text.trim() && Number.isFinite(usd) && usd >= 0 && usd <= READY_LIMITS.maxUsd ? usd : null
}

/** O teto de gasto, opcional. */
export function LimitField({ limited, typed, onLimited, onTyped, hint = "Ao chegar no teto, nada novo começa. O que já começou termina e pode passar um pouco dele." }: { limited: boolean; typed: string; onLimited: (on: boolean) => void; onTyped: (text: string) => void; hint?: string }) {
    const id = useId()
    const wrong = parseLimit(typed) === null
    return (
        <>
            <SwitchRow label="Limitar o gasto" hint={hint} value={limited} set={onLimited} />
            {limited && (
                <div className="space-y-1">
                    <label htmlFor={id} className="block text-xs font-semibold">
                        Teto de gasto (US$)
                    </label>
                    <Input id={id} inputMode="decimal" className="w-32" value={typed} aria-invalid={wrong || undefined} onChange={(event) => onTyped(event.target.value)} />
                    {wrong && <p className="text-xs text-red-300">Informe um valor de 0 a {READY_LIMITS.maxUsd}.</p>}
                </div>
            )}
        </>
    )
}
