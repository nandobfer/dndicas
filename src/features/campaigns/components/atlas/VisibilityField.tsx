"use client"

import { useId, useState } from "react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Checkbox } from "@/core/ui/checkbox"
import type { AtlasVisibility } from "../../atlas/schema"
import { JOURNAL_VISIBILITY_LABELS, JOURNAL_VISIBILITY_MODES, type JournalVisibilityMode } from "../../journal/constants"
import type { JournalMemberOption } from "../../journal/types"

/** Quem vê um item do atlas. "Alguns" só é gravado quando há ao menos um destinatário. */
export function VisibilityField({ value, members, disabled, onChange, label = "Quem vê" }: { value: AtlasVisibility; members: readonly JournalMemberOption[]; disabled: boolean; onChange: (value: AtlasVisibility) => void; label?: string }) {
    const layoutId = useId()
    /** "Alguns" escolhido, ainda sem ninguém marcado. */
    const [choosing, choose] = useState(false)
    const mode: JournalVisibilityMode = choosing ? "members" : value.mode
    return (
        <div role="group" aria-label={label} className="space-y-1.5">
            <p className="text-xs font-semibold text-white/50">{label}</p>
            {/* Botões separados, e não um grupo de rádio: a escolha é gravada na hora, e a seta do teclado revelaria o item sem querer. */}
            <GlassSelector
                fullWidth
                options={JOURNAL_VISIBILITY_MODES.map((item) => ({ value: item, label: <span className="block py-1 text-xs">{JOURNAL_VISIBILITY_LABELS[item]}</span>, activeColor: "bg-primary" }))}
                value={mode}
                disabled={disabled}
                size="sm"
                layoutId={layoutId}
                onChange={(next) => {
                    if (next === mode) return
                    choose(next === "members")
                    if (next !== "members") onChange({ mode: next as JournalVisibilityMode, memberIds: [] })
                }}
            />
            {mode === "members" && (
                <div className="grid gap-1.5">
                    {!members.length && <p className="text-xs text-white/50">Nenhum jogador na campanha ainda.</p>}
                    {members.map((member) => {
                        const chosen = value.mode === "members" && value.memberIds.includes(member.memberId)
                        const others = value.mode === "members" ? value.memberIds.filter((id) => id !== member.memberId) : []
                        return (
                            <label key={member.memberId} className="flex items-center gap-2 text-sm">
                                <Checkbox
                                    checked={chosen}
                                    disabled={disabled || (chosen && !others.length)}
                                    aria-label={member.name}
                                    onCheckedChange={() => {
                                        choose(false)
                                        onChange({ mode: "members", memberIds: chosen ? others : [...others, member.memberId] })
                                    }}
                                />
                                {member.name}
                            </label>
                        )
                    })}
                    {choosing && <p className="text-xs text-amber-300">Escolha ao menos um destinatário.</p>}
                </div>
            )}
        </div>
    )
}
