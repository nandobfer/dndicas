"use client"

import { useState } from "react"
import { Archive } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { PLAN_LIMITS } from "../../../plan/constants"
import { isEssentialBeat, MILESTONE_BEAT_LABELS } from "../../../structure/constants"
import type { StructureItemDto } from "../../../structure/dto"
import { neededBy, timeIn } from "../../../structure/timing"
import { asItem } from "../../../structure/view"
import { PRIORITIES } from "../chapters/part-fields"
import { Section } from "../timeline/timeline-ui"
import { useStructure } from "./structure-context"

/** Minutos e prioridade de um marco da one-shot (DND-169). Vale na hora, sem chamar a IA. */
export function TimeSection({ item }: { item: StructureItemDto }) {
    const { dto, editable, actions } = useStructure()
    const { minutes, required, beat } = timeIn(item.content)
    const [typed, setTyped] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const by = neededBy(dto.items.map(asItem), item.id)
    const fixed = isEssentialBeat(beat) ? `Este é o momento “${MILESTONE_BEAT_LABELS[beat!]}” da aventura: ele é sempre essencial.` : by ? `“${by}” depende deste marco.` : null
    const send = async (next: { minutes: number | null; required: boolean }) => {
        const result = await actions.command({ type: "estimate", id: item.id, ...next })
        if (result === "saved") setTyped(null)
        // O que ele digitou continua no campo.
        else if (result === "conflict") setError("A proposta mudou nesse meio-tempo. Confira e tente de novo.")
        else setError("Não foi possível salvar. Tente de novo.")
    }
    const commit = () => {
        if (typed === null || actions.busy) return
        const next = typed.trim() ? Number(typed) : null
        if (next !== null && !(Number.isInteger(next) && next >= 1 && next <= PLAN_LIMITS.minutes)) return setError(`Use de 1 a ${PLAN_LIMITS.minutes} minutos.`)
        setError(null)
        if (next === minutes) return setTyped(null)
        void send({ minutes: next, required })
    }
    return (
        <Section title="Tempo de mesa" hint={fixed ?? undefined}>
            <div className="flex flex-wrap items-end gap-3">
                <Field id={`proposal-minutes-${item.id}`} label="Minutos">
                    <Input
                        id={`proposal-minutes-${item.id}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={PLAN_LIMITS.minutes}
                        step={5}
                        className="w-28"
                        placeholder="Não sei"
                        aria-invalid={!!error}
                        disabled={!editable}
                        value={typed ?? minutes ?? ""}
                        onChange={(event) => {
                            setError(null)
                            setTyped(event.target.value)
                        }}
                        onBlur={commit}
                        onKeyDown={(event) => {
                            if (event.key !== "Enter") return
                            event.preventDefault()
                            commit()
                        }}
                    />
                </Field>
                <OptionTabs aria-label="Prioridade" size="sm" value={required ? "yes" : "no"} options={PRIORITIES} disabled={!editable || actions.busy || fixed !== null} onChange={(value) => void send({ minutes, required: value === "yes" })} />
            </div>
            {error && (
                <p role="alert" className="text-xs text-amber-200">
                    {error}
                </p>
            )}
            {editable && item.status === "pending" && !fixed && (
                <Button type="button" size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "reserve", id: item.id })}>
                    <Archive aria-hidden /> Reservar para outra hora
                </Button>
            )}
        </Section>
    )
}
