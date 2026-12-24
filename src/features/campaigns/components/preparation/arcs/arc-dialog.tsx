"use client"

import { useState, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { DialogActions, GuardedModal } from "../../closing/ClosingDialog"
import { CheckboxField } from "../../CheckboxField"
import { TextField } from "./arcs-fields"

/** Formulário numa janela que só fecha com o que foi escrito salvo ou descartado de propósito. */
export function FormDialog({ title, description, dirty, pending, problem, submit, onSubmit, onClose, children }: { title: string; description: string; dirty: boolean; pending: boolean; /** Por que ainda não dá para salvar. */ problem?: string | null; submit: string; /** `true`: gravado. */ onSubmit: () => Promise<boolean>; onClose: () => void; children: ReactNode }) {
    return (
        <GuardedModal title={title} description={description} dirty={dirty} busy={pending} onClose={onClose}>
            {(close) => (
                <form
                    className="space-y-4 text-sm"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        if (!problem && !pending) void onSubmit().then((saved) => saved && onClose())
                    }}
                >
                    {children}
                    <DialogActions>
                        {problem && <p className="mr-auto self-center text-xs text-white/60">{problem}</p>}
                        <Button type="button" variant="ghost" disabled={pending} onClick={close}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={pending || Boolean(problem)}>
                            {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} {submit}
                        </Button>
                    </DialogActions>
                </form>
            )}
        </GuardedModal>
    )
}

/** Estado de um formulário que sabe se mudou. */
export function useForm<T extends object>(initial: () => T) {
    const [start] = useState(initial)
    const [form, setForm] = useState(start)
    const set = (change: Partial<T>) => setForm((now) => ({ ...now, ...change }))
    return { form, set, dirty: JSON.stringify(form) !== JSON.stringify(start) }
}

export type EntryDraft = { title: string; body: string } | null
/** A entrada do diário que conta a mudança. */
export function JournalDraft({ value, suggestion, onChange }: { value: EntryDraft; suggestion: string; onChange: (value: EntryDraft) => void }) {
    return (
        <div className="space-y-3 rounded-lg border border-white/10 bg-white/[0.02] p-3">
            <CheckboxField checked={value !== null} onChange={(on) => onChange(on ? { title: suggestion, body: "" } : null)}>
                Registrar no diário, visível só para você
            </CheckboxField>
            {value && (
                <>
                    <TextField label="Título da entrada" value={value.title} max={120} onChange={(title) => onChange({ ...value, title })} />
                    <TextField label="O que aconteceu" value={value.body} rows={4} onChange={(body) => onChange({ ...value, body })} />
                </>
            )}
        </div>
    )
}
export const draftProblem = (value: EntryDraft) => (value && !value.title.trim() ? "Dê um título à entrada do diário." : null)
export const draftOf = (value: EntryDraft) => (value ? { entry: { title: value.title.trim(), body: value.body.trim() } } : {})
