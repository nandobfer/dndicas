"use client"

import type { ReactNode } from "react"
import { X } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { HISTORY_ENTITIES, HISTORY_LIMITS as L, type HistoryEntity } from "../../../history/constants"
import type { HistoryItemDto } from "../../../history/dto"
import type { HistoryEdit } from "../../../history/schema"
import { effective } from "../../../history/types"
import { needsSession } from "../../../history/view"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { PLAN_KIND_LABELS } from "../../../plan/constants"
import { sessionDate } from "./history-ui"
import { useHistory } from "./history-context"

/** Só o que o mestre mudou. As pontas soltas são escritas uma por linha. */
export type HistoryForm = Omit<HistoryEdit, "loose"> & { loose?: string }
export const formEdit = ({ loose, ...form }: HistoryForm): HistoryEdit => ({ ...form, ...(loose === undefined ? {} : { loose: loose.split("\n").map((row) => row.replace(/^\s*[-•]\s*/, "").trim()).filter(Boolean) }) })

const NONE = "nenhum"

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
    return (
        <div className="space-y-1.5">
            <p className="text-xs font-medium text-white/80">{label}</p>
            {children}
            {hint && <p className="text-xs text-white/50">{hint}</p>}
        </div>
    )
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void }) {
    return (
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger aria-label={label}>
                <SelectValue placeholder="Escolha" />
            </SelectTrigger>
            <SelectContent>
                {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                        {option.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

export function HistoryFields({ item, form, onChange }: { item: HistoryItemDto; form: HistoryForm; onChange: (change: HistoryForm) => void }) {
    const { dto, items } = useHistory()
    const now = effective(item)
    const { kind } = item
    const people = dto.items.filter((row) => row.kind === "entity" && row.status !== "rejected")
    const involved = form.involved ?? now.involved.filter((id) => items.has(id) && items.get(id)!.status !== "rejected")
    const chapters = form.chapters ?? now.chapters
    const next = form.next ?? now.next
    const nodes = dto.plan.nodes.filter((node) => kind !== "session" || node.kind === "session")
    // Com uma sessão já planejada, a sugestão só diz o que muda.
    const planned = kind === "next" && !now.next
    return (
        <div className="space-y-4">
            {!planned && (
                <Field label="Título">
                    <Input aria-label="Título" maxLength={L.title} value={form.title ?? now.title} onChange={(event) => onChange({ title: event.target.value })} />
                </Field>
            )}
            {kind === "session" && (
                <Field label="Data" hint="Escreva como lembrar: 12/03/2024, março de 2024 ou verão de 2024. Vazio: data desconhecida.">
                    <Input aria-label="Data" maxLength={L.when} value={form.date ?? now.when?.text ?? ""} onChange={(event) => onChange({ date: event.target.value })} />
                </Field>
            )}
            {kind === "event" && (
                <Field label="Sessão em que aconteceu">
                    <Choice label="Sessão em que aconteceu" value={form.session === undefined && needsSession(item) ? "" : ((form.session === undefined ? now.session : form.session) ?? NONE)} onChange={(value) => onChange({ session: value === NONE ? null : value })} options={[{ value: NONE, label: "Sem sessão definida" }, ...dto.sessions.flatMap(({ id }) => (items.has(id) ? [{ value: id, label: `${effective(items.get(id)!).title} · ${sessionDate(items.get(id)!, dto.sessions)}` }] : []))]} />
                </Field>
            )}
            {kind === "entity" && (
                <Field label="Tipo">
                    <Choice label="Tipo" value={form.entity ?? now.entity ?? "npc"} onChange={(value) => onChange({ entity: value as HistoryEntity })} options={HISTORY_ENTITIES.map((value) => ({ value, label: JOURNAL_ENTRY_KIND_LABELS[value] }))} />
                </Field>
            )}
            {(kind !== "next" || planned) && (
                <Field label={kind === "session" ? "Resumo" : kind === "point" ? "Situação" : planned ? "O que mudou para esta sessão" : "Texto"}>
                    <Textarea aria-label={kind === "session" ? "Resumo" : kind === "point" ? "Situação" : planned ? "O que mudou para esta sessão" : "Texto"} rows={7} maxLength={L.text} value={form.text ?? now.text} onChange={(event) => onChange({ text: event.target.value })} />
                </Field>
            )}
            {kind === "event" && people.length > 0 && (
                <Field label="Quem participa">
                    {involved.length > 0 && (
                        <ul aria-label="Quem participa" className="flex flex-wrap gap-1.5">
                            {involved.map((id) => (
                                <li key={id} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-white/15 pl-2.5 text-xs text-white">
                                    {effective(items.get(id)!).title}
                                    <button type="button" aria-label={`Tirar ${effective(items.get(id)!).title}`} className="grid size-8 place-items-center rounded-full text-white/60 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => onChange({ involved: involved.filter((other) => other !== id) })}>
                                        <X className="size-3.5" aria-hidden />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {involved.length < L.involved && people.length > involved.length && <Choice label="Acrescentar quem participa" value="" onChange={(id) => id && onChange({ involved: [...involved, id] })} options={people.filter((row) => !involved.includes(row.id)).map((row) => ({ value: row.id, label: effective(row).title }))} />}
                </Field>
            )}
            {(kind === "session" || kind === "event" || kind === "point") && nodes.length > 0 && (
                <Field label="No plano" hint={kind === "event" ? "O item escolhido fica marcado como acontecido quando você aprovar." : kind === "point" ? "É onde o “Agora” do plano vai ficar." : undefined}>
                    <Choice label="No plano" value={(form.node === undefined ? now.node : form.node) ?? NONE} onChange={(value) => onChange({ node: value === NONE ? null : value })} options={[{ value: NONE, label: "Nenhum item do plano" }, ...nodes.map((node) => ({ value: node.id, label: `${"– ".repeat(node.depth)}${node.title} (${PLAN_KIND_LABELS[node.kind].toLowerCase()})` }))]} />
                </Field>
            )}
            {kind === "point" && (
                <Field label="Pontas soltas" hint="Uma por linha.">
                    <Textarea aria-label="Pontas soltas" rows={5} value={form.loose ?? now.loose.join("\n")} onChange={(event) => onChange({ loose: event.target.value })} />
                </Field>
            )}
            {kind === "next" && next && (
                <>
                    {chapters.map((chapter, i) => {
                        const set = (change: Partial<typeof chapter>) => onChange({ chapters: chapters.map((row, at) => (at === i ? { ...row, ...change } : row)) })
                        return (
                            <Field key={i} label={`Capítulo ${i + 1}`}>
                                <Input aria-label={`Título do capítulo ${i + 1}`} maxLength={L.title} value={chapter.title} onChange={(event) => set({ title: event.target.value })} />
                                <Textarea aria-label={`Texto do capítulo ${i + 1}`} rows={3} maxLength={L.text} value={chapter.text} onChange={(event) => set({ text: event.target.value })} />
                                <button type="button" className="rounded text-xs text-red-300 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => onChange({ chapters: chapters.filter((_, at) => at !== i) })}>
                                    Tirar este capítulo
                                </button>
                            </Field>
                        )
                    })}
                    <Field label="Próxima sessão">
                        <Input aria-label="Título da próxima sessão" maxLength={L.title} value={next.title} onChange={(event) => onChange({ next: { ...next, title: event.target.value } })} />
                        <Textarea aria-label="Texto da próxima sessão" rows={6} maxLength={L.text} value={next.text} onChange={(event) => onChange({ next: { ...next, text: event.target.value } })} />
                    </Field>
                </>
            )}
        </div>
    )
}
