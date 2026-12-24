"use client"

import type { ClockDto } from "../../../arcs/dto"
import { ClockDial } from "./ClockDial"
import { draftOf, draftProblem, FormDialog, JournalDraft, useForm, type EntryDraft } from "./arc-dialog"
import { EntriesField, StepField, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

/** O mestre move o relógio por algo que o sistema não viu. */
export function MoveDialog({ clock, onClose }: { clock: ClockDto; onClose: () => void }) {
    const { actions } = useArcs()
    const { form, set, dirty } = useForm(() => ({ delta: clock.value === clock.segments ? -1 : 1, note: "", fact: [] as string[], entry: null as EntryDraft }))
    const next = Math.min(clock.segments, Math.max(0, clock.value + form.delta))
    return (
        <FormDialog
            title={`Mover “${clock.title}”`}
            description="Para algo que você decidiu ou que aconteceu fora do que o sistema acompanha."
            dirty={dirty}
            pending={actions.pending}
            problem={next === clock.value ? "Ele já está no limite." : draftProblem(form.entry)}
            submit="Mover relógio"
            onSubmit={() => actions.run({ method: "post", path: "moves", body: { clockId: clock.id, delta: form.delta, note: form.note.trim(), factId: form.fact[0] ?? null, ...draftOf(form.entry) } })}
            onClose={onClose}
        >
            <div className="flex flex-wrap items-center gap-4">
                <ClockDial value={clock.value} next={next} segments={clock.segments} className="size-20" />
                <StepField label="Quanto" value={form.delta} max={clock.segments} onChange={(delta) => set({ delta })} />
            </div>
            <TextField label="Por quê" value={form.note} max={2000} rows={2} placeholder="Opcional. Só você lê." onChange={(note) => set({ note })} />
            <EntriesField label="O que aconteceu no diário" hint="Opcional. Uma entrada marcada como “Já aconteceu na história”." value={form.fact} onChange={(fact) => set({ fact })} />
            <JournalDraft value={form.entry} suggestion={clock.title} onChange={(entry) => set({ entry })} />
        </FormDialog>
    )
}
