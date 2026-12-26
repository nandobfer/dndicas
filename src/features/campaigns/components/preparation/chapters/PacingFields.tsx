"use client"

import { useId } from "react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { CHAPTER_PACE_LABELS, CHAPTER_PACES } from "../../../chapters/constants"
import type { ChaptersDto } from "../../../chapters/dto"
import type { PlanPacing } from "../../../chapters/types"
import { SessionCountField } from "../../FormatFields"
import { DurationField } from "./DurationField"

/** Quanto o grupo joga e em que ritmo. `sessions`: só na one-shot, que tem um número previsto (DND-169). */
export function PacingFields({ value, recent, planned, sessions, disabled = false, onChange }: { value: PlanPacing; sessions?: { value: number | null; onChange: (sessions: number | null) => void; onPending?: (pending: boolean) => void }; recent: ChaptersDto["recent"]; planned: ChaptersDto["planned"]; disabled?: boolean; onChange: (value: PlanPacing) => void }) {
    const id = useId()
    return (
        <div className="flex flex-wrap gap-x-6 gap-y-4">
            {sessions && <SessionCountField value={sessions.value} disabled={disabled} onChange={sessions.onChange} onPending={sessions.onPending} />}
            <DurationField value={value.minutes} recent={recent} planned={planned} disabled={disabled} unknown="As sessões aparecem como curta, média ou longa, sem horas." onChange={(minutes) => onChange({ ...value, minutes })} />
            <div className="min-w-0 space-y-1.5">
                <span id={`${id}-pace`} className="block text-sm font-medium text-white">
                    Ritmo da mesa
                </span>
                <OptionTabs aria-labelledby={`${id}-pace`} disabled={disabled} value={value.pace} options={CHAPTER_PACES.map((pace) => ({ value: pace, label: CHAPTER_PACE_LABELS[pace] }))} onChange={(pace) => onChange({ ...value, pace })} />
            </div>
        </div>
    )
}
