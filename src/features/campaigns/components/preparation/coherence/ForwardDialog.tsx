"use client"

import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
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

/** `latest`: a versão de agora. O pedido leva a que estava na tela ao abrir: se ela mudar ou sumir, o texto fica, e o mestre confere antes de seguir. */
export function ForwardDialog({ latest, title, ids, targets, suggestion, actions, onForwarded, onClose }: { latest: ForwardInput["from"] | null; /** O ponto, como está agora. */ title: string; ids: readonly string[]; targets: Targets; suggestion: string; actions: CoherenceActions; onForwarded?: () => void; onClose: () => void }) {
    const [id] = useState(randomId)
    const [from, accept] = useState(latest)
    const changed = latest === null || JSON.stringify(latest) !== JSON.stringify(from)
    const { form, set, dirty } = useForm(() => ({ text: suggestion.slice(0, L.text), chosen: adjustable(ids, targets).slice(0, L.targets) }))
    const chosen = adjustable(form.chosen, targets)
    const problem = changed ? "Confira o que mudou antes de encaminhar." : form.text.trim().length < 3 ? "Diga o que deve mudar." : !chosen.length ? "Escolha o que ajustar." : null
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
                if (!from) return false
                const done = await actions.run({ method: "post", path: "forward", body: { id, from, targets: chosen, text: form.text.trim() } })
                if (done) onForwarded?.()
                return done
            }}
            onClose={onClose}
        >
            {changed && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                    <span className="min-w-0 flex-1 basis-56 break-words">{latest ? `Este ponto mudou depois que você abriu esta janela. Agora: ${title}. Confira se o seu texto ainda serve.` : "Este ponto não existe mais, então não há o que encaminhar. Seu texto continua aqui para copiar."}</span>
                    {latest && (
                        <Button size="sm" variant="outline" onClick={() => accept(latest)}>
                            Usar a versão atual
                        </Button>
                    )}
                </div>
            )}
            <TextField label="O que deve mudar" value={form.text} rows={4} max={L.text} onChange={(text) => set({ text })} hint={from?.type === "impact" ? "Só este texto segue. A hipótese não vai junto: ela não aconteceu." : undefined} />
            <Field label="Onde">
                <ul className="space-y-2">
                    {known.map((target) => {
                        const { title, where, hold } = targets[target]!
                        return (
                            <li key={target}>
                                <CheckboxField checked={chosen.includes(target)} disabled={hold !== null} onChange={(on) => set({ chosen: on ? [...chosen, target] : chosen.filter((row) => row !== target) })}>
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
