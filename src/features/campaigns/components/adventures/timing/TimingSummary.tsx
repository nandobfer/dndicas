"use client"

import { useState, type ComponentProps } from "react"
import { Timer } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { useTimingSummary } from "../../../hooks/useAdventureTiming"
import { summaryText } from "../../../timing/view"
import { TimingDialog } from "./TimingDialog"

export const TIMING_LABEL = "Comparar durações"

/** Abre a comparação entre o previsto e o tempo de mesa (DND-180), só para o dono. */
export function TimingButton({ campaignId, ...props }: { campaignId: string } & Pick<ComponentProps<typeof Button>, "variant" | "className">) {
    const [open, show] = useState(false)
    return (
        <>
            <Button type="button" size="sm" {...props} onClick={() => show(true)}>
                <Timer aria-hidden /> {TIMING_LABEL}
            </Button>
            {open && <TimingDialog campaignId={campaignId} close={() => show(false)} />}
        </>
    )
}

/** Quantas execuções há e quantas estimativas elas pedem para rever. Sem nenhuma, não ocupa a tela. */
export function TimingSummary({ campaignId }: { campaignId: string }) {
    const { data } = useTimingSummary(campaignId)
    if (!data?.runs) return null
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-white/70">
            <p>{summaryText(data)}</p>
            <TimingButton campaignId={campaignId} variant="outline" />
        </div>
    )
}
