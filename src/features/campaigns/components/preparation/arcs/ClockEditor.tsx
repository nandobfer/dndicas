"use client"

import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { randomId } from "@/lib/random-id"
import { ARC_LIMITS as L, HOURS_IN_DAY, TRIGGER_KIND_LABELS, TRIGGER_KINDS, type TriggerKind } from "../../../arcs/constants"
import type { ClockDto } from "../../../arcs/dto"
import type { TriggerInput } from "../../../arcs/schema"
import { CheckboxField } from "../../CheckboxField"
import { ClockDial } from "./ClockDial"
import { FormDialog, useForm } from "./arc-dialog"
import { Counter, DurationField, Field, OptionalSelect, StepField, StoryDateField, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

/** Um rascunho pode estar incompleto; `ready` só devolve o que dá para gravar. */
interface TriggerDraft {
    id: string
    kind: TriggerKind
    step: number
    every: number | null
    text: string
    clockId: string | null
}
const draftOf = (trigger: ClockDto["triggers"][number]): TriggerDraft => ({ id: trigger.id, kind: trigger.kind, step: trigger.step, every: trigger.kind === "time" ? trigger.every : 2 * HOURS_IN_DAY, text: trigger.kind === "fact" ? trigger.text : "", clockId: trigger.kind === "clock" ? trigger.clockId : null })
function ready({ id, kind, step, every, text, clockId }: TriggerDraft): TriggerInput | null {
    if (kind === "time") return every === null ? null : { id, kind, every, step }
    if (kind === "fact") return text.trim() ? { id, kind, text: text.trim(), step } : null
    return clockId ? { id, kind, clockId, step } : null
}
const KINDS = TRIGGER_KINDS.map((value) => ({ value, label: TRIGGER_KIND_LABELS[value] }))

/** Criar ou editar um relógio. */
export function ClockEditor({ clock, arcId = null, onClose }: { clock?: ClockDto; arcId?: string | null; onClose: () => void }) {
    const { data, actions } = useArcs()
    const { form, set, dirty } = useForm(() => ({
        id: clock?.id ?? randomId(),
        arcId: clock ? clock.arcId : arcId,
        title: clock?.title ?? "",
        note: clock?.note ?? "",
        segments: clock?.segments ?? 4,
        effect: clock?.effect ?? "",
        timed: (clock?.deadline ?? null) !== null,
        deadline: clock?.deadline ?? null,
        triggers: (clock?.triggers ?? []).map(draftOf),
    }))
    const others = data.clocks.filter((row) => row.id !== form.id)
    const triggers = form.triggers.map(ready)
    const change = (id: string, patch: Partial<TriggerDraft>) => set({ triggers: form.triggers.map((row) => (row.id === id ? { ...row, ...patch } : row)) })
    const problem = !form.title.trim() ? "Dê um nome ao relógio." : triggers.includes(null) ? "Complete o que move o relógio." : form.timed && form.deadline === null ? "Escolha a data do prazo." : null
    const save = () =>
        actions.run({
            method: "put",
            path: `clocks/${form.id}`,
            ...(clock ? { revision: clock.revision } : {}),
            body: { arcId: form.arcId, title: form.title.trim(), note: form.note.trim(), segments: form.segments, effect: form.effect.trim(), deadline: form.timed ? form.deadline : null, triggers: triggers.filter((row) => row !== null) },
        })
    return (
        <FormDialog title={clock ? "Editar relógio" : "Novo relógio"} description="Ele propõe avanços sozinho, e só anda quando você aceita." dirty={dirty} pending={actions.pending} problem={problem} submit={clock ? "Salvar relógio" : "Criar relógio"} onSubmit={save} onClose={onClose}>
            <TextField label="Nome" value={form.title} max={L.title} placeholder="Ex.: O ritual do eclipse" onChange={(title) => set({ title })} />
            <div className="flex flex-wrap items-center gap-4">
                <ClockDial value={Math.min(clock?.value ?? 0, form.segments)} segments={form.segments} />
                <Counter label="segmentos" value={form.segments} min={L.segmentsMin} max={L.segments} onChange={(segments) => set({ segments })} />
            </div>
            <OptionalSelect label="Arco" value={form.arcId} none="Nenhum" options={data.arcs} onChange={(next) => set({ arcId: next })} />
            <TextField label="O que acontece quando completar" value={form.effect} rows={2} placeholder="Ex.: O portal se abre sobre a cidade." onChange={(effect) => set({ effect })} />
            <Field label="O que move este relógio">
                <ul className="space-y-3">
                    {form.triggers.map((trigger, i) => (
                        <li key={trigger.id} aria-label={`Gatilho ${i + 1}`} className="space-y-3 rounded-lg border border-white/10 bg-white/[0.02] p-3">
                            <div className="flex items-center gap-2">
                                <OptionTabs aria-label={`Tipo do gatilho ${i + 1}`} className="min-w-0 flex-1" options={KINDS.filter(({ value }) => value !== "clock" || others.length > 0)} value={trigger.kind} onChange={(kind) => change(trigger.id, { kind })} />
                                <Button type="button" size="icon" variant="ghost" aria-label={`Tirar o gatilho ${i + 1}`} onClick={() => set({ triggers: form.triggers.filter((row) => row.id !== trigger.id) })}>
                                    <Trash2 aria-hidden />
                                </Button>
                            </div>
                            {trigger.kind === "time" && <DurationField label="A cada" value={trigger.every} onChange={(every) => change(trigger.id, { every })} hint="Conta só o tempo que passar daqui em diante." />}
                            {trigger.kind === "fact" && <TextField label="Quando acontecer" value={trigger.text} max={L.note} rows={2} placeholder="Ex.: O grupo ajuda a facção rival" hint="A IA procura isto nos fatos confirmados do diário e mostra o trecho." onChange={(text) => change(trigger.id, { text })} />}
                            {trigger.kind === "clock" && <OptionalSelect label="Quando este relógio completar" value={trigger.clockId} none="Escolha um relógio" options={others} onChange={(clockId) => change(trigger.id, { clockId })} />}
                            <StepField label="Este relógio" value={trigger.step} max={L.segments} onChange={(step) => change(trigger.id, { step })} />
                        </li>
                    ))}
                </ul>
                {form.triggers.length < L.triggers && (
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ triggers: [...form.triggers, { id: randomId(), kind: "time", step: 1, every: 2 * HOURS_IN_DAY, text: "", clockId: null }] })}>
                        <Plus aria-hidden /> Gatilho
                    </Button>
                )}
            </Field>
            <CheckboxField checked={form.timed} onChange={(timed) => set({ timed, deadline: timed ? (form.deadline ?? data.now) : form.deadline })}>
                Tem prazo
            </CheckboxField>
            {form.timed && <StoryDateField label="Prazo" value={form.deadline} onChange={(deadline) => set({ deadline })} />}
            <TextField label="Anotações" value={form.note} max={L.note} rows={2} onChange={(note) => set({ note })} />
        </FormDialog>
    )
}
