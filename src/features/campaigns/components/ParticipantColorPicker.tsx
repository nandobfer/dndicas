"use client"
import { useState } from "react"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassCard, GlassCardContent, GlassCardHeader, GlassCardTitle } from "@/components/ui/glass-card"
import { CAMPAIGN_COLORS } from "../constants"
import { useCampaignAction } from "../hooks/useCampaigns"

export function ParticipantColorPicker({ id, color }: { id: string; color: string }) {
    const [value, setValue] = useState(color),
        save = useCampaignAction(id)
    return (
        <GlassCard>
            <GlassCardHeader>
                <GlassCardTitle className="text-base">Minha cor</GlassCardTitle>
            </GlassCardHeader>
            <GlassCardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                    {CAMPAIGN_COLORS.map((hex) => (
                        <button
                            type="button"
                            key={hex}
                            aria-label={`Usar ${hex}`}
                            aria-pressed={value === hex}
                            className="grid size-8 place-items-center rounded-full border border-white/30 aria-pressed:ring-2 aria-pressed:ring-foreground"
                            style={{ backgroundColor: hex }}
                            onClick={() => setValue(hex)}
                        >
                            {value === hex && <Check size={18} className="text-black" />}
                        </button>
                    ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm">
                        <input
                            aria-label="Cor personalizada"
                            className="size-9 cursor-pointer bg-transparent"
                            type="color"
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                        />
                        {value}
                    </label>
                    <Button disabled={save.isPending || color === value} onClick={() => save.mutate({ kind: "color", primaryColor: value })}>
                        Salvar cor
                    </Button>
                </div>
            </GlassCardContent>
        </GlassCard>
    )
}
