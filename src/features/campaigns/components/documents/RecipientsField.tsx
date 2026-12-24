"use client"

import { useId } from "react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { Checkbox } from "@/core/ui/checkbox"
import type { Recipients } from "../../journal/reveal"
import type { CampaignMember } from "../../types"

export interface Audience {
    all: boolean
    ids: string[]
}
export const recipientsOf = ({ all, ids }: Audience): Recipients | null => (all ? "all" : ids.length ? ids : null)

/** Todos ou só alguns jogadores. `note` diz algo sobre cada um, como quem já lê. */
export function RecipientsField({ label, players, value, note, allLabel = "Todos os jogadores", onChange }: { label: string; players: readonly CampaignMember[]; value: Audience; note?: (id: string) => string | null; allLabel?: string; onChange: (value: Audience) => void }) {
    const id = useId()
    if (!players.length) return <p className="text-sm text-white/60">Nenhum jogador entrou na campanha ainda.</p>
    return (
        <div role="group" aria-label={label} className="space-y-2">
            <OptionTabs aria-label={label} value={value.all ? "all" : "some"} options={[{ value: "all", label: allLabel }, { value: "some", label: "Escolher jogadores" }]} onChange={(next) => onChange({ ...value, all: next === "all" })} />
            {!value.all && (
                <ul className="space-y-1">
                    {players.map((player) => (
                        <li key={player.id} className="flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2 pointer-coarse:min-h-11">
                            <Checkbox id={`${id}-${player.id}`} checked={value.ids.includes(player.id)} onCheckedChange={(on) => onChange({ ...value, ids: on ? [...value.ids, player.id] : value.ids.filter((other) => other !== player.id) })} />
                            <StaticMemberAvatar name={player.name} color={player.primaryColor} imageUrl={player.avatarUrl} className="size-6" />
                            <label htmlFor={`${id}-${player.id}`} className="min-w-0 flex-1 cursor-pointer truncate text-sm">
                                {player.name}
                            </label>
                            {note?.(player.id) && <span className="text-xs text-white/50">{note(player.id)}</span>}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
