"use client"

import { useState } from "react"
import { randomId } from "@/lib/random-id"
import { COHERENCE_LIMITS as L } from "../../../coherence/constants"
import type { CoherenceDto } from "../../../coherence/dto"
import type { ForwardInput } from "../../../coherence/schema"
import type { CoherenceActions } from "../../../hooks/useCoherence"
import { HOLD_LABELS } from "../../../reconcile/constants"
import { CheckboxField } from "../../CheckboxField"
import { FormDialog, useForm } from "../arcs/arc-dialog"
import { Field, TextField } from "../arcs/arcs-fields"

type Targets = CoherenceDto["targets"]
/** O que os Ajustes ainda podem mudar. */
export const adjustable = (ids: readonly string[], targets: Targets) => ids.filter((id) => targets[id] && !targets[id].hold)

/** Leva aos Ajustes da preparação só o texto que o mestre confirma aqui. */
export function ForwardDialog({ from, ids, targets, suggestion, actions, onForwarded, onClose }: { from: ForwardInput["from"]; ids: readonly string[]; targets: Targets; suggestion: string; actions: CoherenceActions; onForwarded?: () => void; onClose: () => void }) {
    const [id] = useState(randomId)
    const { form, set, dirty } = useForm(() => ({ text: suggestion.slice(0, L.text), chosen: adjustable(ids, targets).slice(0, L.targets) }))
    const problem = form.text.trim().length < 3 ? "Diga o que deve mudar." : !form.chosen.length ? "Escolha o que ajustar." : null
    const known = ids.filter((target) => targets[target])
    return (
        <FormDialog
            title="Encaminhar para ajustes"
            description="Nada muda agora. Em Ajustes da preparação, a IA propõe o texto novo, e você aceita ou recusa cada mudança."
            dirty={dirty}
            pending={actions.pending}
            problem={problem}
            submit="Encaminhar"
            onSubmit={async () => {
                const done = await actions.run({ method: "post", path: "forward", body: { id, from, targets: form.chosen, text: form.text.trim() } })
                if (done) onForwarded?.()
                return done
            }}
            onClose={onClose}
        >
            <TextField label="O que deve mudar" value={form.text} rows={4} max={L.text} onChange={(text) => set({ text })} hint={from.type === "impact" ? "Só este texto segue. A hipótese não vai junto: ela não aconteceu." : undefined} />
            <Field label="Onde">
                <ul className="space-y-2">
                    {known.map((target) => {
                        const { title, where, hold } = targets[target]!
                        return (
                            <li key={target}>
                                <CheckboxField checked={form.chosen.includes(target)} disabled={hold !== null} onChange={(on) => set({ chosen: on ? [...form.chosen, target] : form.chosen.filter((row) => row !== target) })}>
                                    <span className="break-words text-white">{title}</span>
                                    <span className="text-white/60">{[where, hold && HOLD_LABELS[hold]].filter(Boolean).map((text) => ` · ${text}`)}</span>
                                </CheckboxField>
                            </li>
                        )
                    })}
                </ul>
            </Field>
        </FormDialog>
    )
}
