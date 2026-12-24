"use client"

import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { ARC_LIMITS as L, CERTAINTIES, CERTAINTY_LABELS, SPAN_KIND_LABELS, SPAN_KINDS, type Certainty, type SpanKind } from "../../../arcs/constants"
import type { SpanDto } from "../../../arcs/dto"
import type { StoryDate } from "../../../arcs/types"
import type { PlanNode } from "../../../plan/types"
import { CheckboxField } from "../../CheckboxField"
import { FormDialog, useForm } from "./arc-dialog"
import { DurationField, EntriesField, Field, OptionalSelect, StoryDateField, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

const CERTAINTY_OPTIONS = CERTAINTIES.map((value) => ({ value, label: CERTAINTY_LABELS[value] }))
const CertaintyField = ({ value, onChange }: { value: Certainty; onChange: (value: Certainty) => void }) => (
    <Field label="Certeza">
        <OptionTabs aria-label="Certeza" options={CERTAINTY_OPTIONS} value={value} onChange={onChange} />
    </Field>
)

/** Um trecho de tempo que passou. É ele que move a data da história e os relógios. */
export function SpanDialog({ span, playId = null, onClose }: { span?: SpanDto; playId?: string | null; onClose: () => void }) {
    const { data, actions } = useArcs()
    const { form, set, dirty } = useForm(() => ({
        id: span?.id ?? randomId(),
        kind: span?.kind ?? ((playId ? "session" : "travel") as SpanKind),
        title: span?.title ?? "",
        hours: span?.hours ?? null,
        certainty: span?.certainty ?? ("exact" as Certainty),
        note: span?.note ?? "",
        playId: span ? span.playId : playId,
        entry: span?.entryId ? [span.entryId] : ([] as string[]),
        routeId: span?.routeId ?? null,
    }))
    const unknown = form.certainty === "unknown"
    const taken = new Set(data.spans.flatMap((row) => (row.playId && row.id !== form.id ? [row.playId] : [])))
    const submit = () =>
        actions.run({
            method: "put",
            path: `spans/${form.id}`,
            ...(span ? { revision: span.revision } : {}),
            body: { kind: form.kind, title: form.title.trim(), hours: unknown ? null : form.hours, certainty: form.certainty, note: form.note.trim(), playId: form.kind === "session" ? form.playId : null, entryId: form.entry[0] ?? null, routeId: form.kind === "travel" ? form.routeId : null },
        })
    return (
        <FormDialog title={span ? "Corrigir tempo" : "Registrar tempo"} description="A data da história anda este tanto, e os relógios propõem o que mudou." dirty={dirty} pending={actions.pending} problem={!unknown && form.hours === null ? "Informe quanto tempo passou." : null} submit="Salvar" onSubmit={submit} onClose={onClose}>
            <Field label="O que foi">
                <Select value={form.kind} onValueChange={(kind) => set({ kind: kind as SpanKind })}>
                    <SelectTrigger aria-label="O que foi">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {SPAN_KINDS.map((kind) => (
                            <SelectItem key={kind} value={kind}>
                                {SPAN_KIND_LABELS[kind]}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </Field>
            <CertaintyField value={form.certainty} onChange={(certainty) => set({ certainty })} />
            {unknown ? <p className="text-xs text-white/60">Nada se move até você dizer quanto tempo passou.</p> : <DurationField label="Quanto tempo passou" value={form.hours} onChange={(hours) => set({ hours })} />}
            <TextField label="Título" value={form.title} max={L.title} placeholder="Ex.: Viagem até Nevernáutica" onChange={(title) => set({ title })} />
            {form.kind === "session" && data.plays.length > 0 && <OptionalSelect label="Sessão jogada" value={form.playId} none="Nenhuma" options={data.plays.filter((play) => !taken.has(play.id))} onChange={(next) => set({ playId: next })} />}
            {form.kind === "travel" && data.routes.length > 0 && <OptionalSelect label="Trajeto do atlas" value={form.routeId} none="Nenhum" options={data.routes.map(({ id, name }) => ({ id, title: name }))} onChange={(routeId) => set({ routeId })} />}
            <EntriesField label="Entrada do diário" hint="Opcional." value={form.entry} onChange={(entry) => set({ entry })} />
            <TextField label="Anotação" value={form.note} max={L.note} rows={2} onChange={(note) => set({ note })} />
        </FormDialog>
    )
}

/** Algo que tem data: já aconteceu ou está marcado. Não move o tempo. */
export function DateDialog({ value, nodes, onClose }: { value?: StoryDate; nodes: readonly PlanNode[]; onClose: () => void }) {
    const { data, actions } = useArcs()
    const { form, set, dirty } = useForm(() => ({
        id: value?.id ?? randomId(),
        title: value?.title ?? "",
        certainty: value?.certainty ?? ("exact" as Certainty),
        start: value ? value.start : data.now,
        long: (value?.end ?? null) !== null,
        end: value?.end ?? null,
        note: value?.note ?? "",
        entry: value?.entryId ? [value.entryId] : ([] as string[]),
        nodeId: value?.nodeId ?? null,
    }))
    const known = form.certainty !== "unknown"
    const long = known && form.long
    const problem = !form.title.trim() ? "Dê um nome à data." : known && form.start === null ? "Escolha a data." : long && (form.end === null || form.end < form.start!) ? "O fim precisa vir depois do começo." : null
    const submit = () =>
        actions.run({
            method: "put",
            path: `dates/${form.id}`,
            ...(value ? { revision: value.revision } : {}),
            body: { title: form.title.trim(), start: known ? form.start : null, end: long ? form.end : null, certainty: form.certainty, note: form.note.trim(), entryId: form.entry[0] ?? null, nodeId: form.nodeId },
        })
    return (
        <FormDialog title={value ? "Editar data" : "Marcar data"} description="Um festival, um prazo do mundo ou algo que já aconteceu. Não faz o tempo passar." dirty={dirty} pending={actions.pending} problem={problem} submit="Salvar data" onSubmit={submit} onClose={onClose}>
            <TextField label="Nome" value={form.title} max={L.title} placeholder="Ex.: Eclipse" onChange={(title) => set({ title })} />
            <CertaintyField value={form.certainty} onChange={(certainty) => set({ certainty, start: form.start ?? data.now })} />
            {known && <StoryDateField label="Começo" value={form.start} onChange={(start) => set({ start })} />}
            {known && (
                <CheckboxField checked={form.long} onChange={(on) => set({ long: on, end: on ? (form.end ?? form.start) : form.end })}>
                    Dura mais de um dia
                </CheckboxField>
            )}
            {long && <StoryDateField label="Fim" value={form.end} onChange={(end) => set({ end })} />}
            <EntriesField label="Entrada do diário" hint="Opcional." value={form.entry} onChange={(entry) => set({ entry })} />
            {nodes.length > 0 && <OptionalSelect label="Item do plano" value={form.nodeId} none="Nenhum" options={nodes} onChange={(nodeId) => set({ nodeId })} />}
            <TextField label="Anotação" value={form.note} max={L.note} rows={2} onChange={(note) => set({ note })} />
        </FormDialog>
    )
}
