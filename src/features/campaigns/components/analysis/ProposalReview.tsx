"use client"

import { useId, useState } from "react"
import { X } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/lib/utils"
import type { ItemStatus } from "../../analysis/constants"
import { diffLines } from "../../analysis/diff"
import type { AnalysisItem, SessionAnalysis, WikiProposal } from "../../analysis/types"
import { nextBody, WIKI_GROUPS, wikiGroupOf, wikiGroups, type WikiEdit } from "../../analysis/wiki"
import { analysisImageUrl } from "../../hooks/useSessionAnalysis"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS, JOURNAL_STATUS_LABELS, JOURNAL_VISIBILITY_LABELS, statusesOf, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import type { Campaign } from "../../types"
import type { Review } from "./ReviewItem"

const statusName = (status: JournalEntryStatus | null) => (status ? JOURNAL_STATUS_LABELS[status] : "sem situação")

/** "Hoje no diário × Proposta", com o que muda no texto e nos demais campos. */
export function ProposalCompare({ proposal: p, status }: { proposal: WikiProposal; status: ItemStatus }) {
    const known = p.relations.filter((r) => r.known),
        unknown = p.relations.filter((r) => !r.known)
    // Aprovada, a entrada já tem o texto: comparar de novo mostraria um acréscimo que não vai acontecer.
    const open = status !== "approved"
    const lines = diffLines(p.current?.body ?? "", nextBody(p.current?.body ?? "", p))
    return (
        <div className="space-y-3 text-sm">
            <h4 className="font-semibold">{p.title}</h4>
            <p className="text-xs text-muted-foreground">
                {p.current ? `Atualiza a entrada “${p.current.title}” (${p.current.published ? "publicada" : "rascunho"}${p.current.dirty && p.current.published ? ", com alterações não publicadas" : ""}).` : p.target === "new" ? "Cria uma entrada no diário." : p.target ? `Cria a entrada vinculada a “${p.options.find((o) => o.id === p.target)?.title ?? p.title}”.` : "Pode ser mais de um registro: edite e escolha qual."}
            </p>
            {!p.target && open && p.options.length > 0 && (
                <ul className="list-inside list-disc text-xs text-amber-300" aria-label="Registros possíveis">
                    {p.options.map((o) => (
                        <li key={o.id}>
                            {o.title} ({JOURNAL_ENTRY_KIND_LABELS[o.kind]})
                        </li>
                    ))}
                </ul>
            )}
            {p.conflict && open && (
                <div role="note" className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200">
                    A sessão contradiz este trecho do diário: “{p.conflict}”
                </div>
            )}
            {open && p.current ? (
                <div className="grid gap-3 md:grid-cols-2">
                    <Side title="Hoje no diário" lines={lines.filter((l) => l.type !== "added")} />
                    <Side title="Proposta" lines={lines.filter((l) => l.type !== "removed")} />
                </div>
            ) : (
                <p className="whitespace-pre-wrap">{p.text}</p>
            )}
            <ul className="space-y-1 text-xs text-muted-foreground">
                {p.status && <li>Situação: {p.current ? `${statusName(p.current.status)} → ${statusName(p.status)}` : statusName(p.status)}</li>}
                {p.aliases.length > 0 && <li>Apelidos: {p.aliases.map((a) => `${a.name}${a.secret ? " (só mestre)" : ""}`).join(", ")}</li>}
                {known.length > 0 && <li>Relações: {known.map((r) => (r.label ? `${r.name} (${r.label})` : r.name)).join(", ")}</li>}
                {unknown.length > 0 && open && <li className="text-amber-300">Sem entrada no diário, a relação fica de fora: {unknown.map((r) => r.name).join(", ")}</li>}
                {p.timeline && <li>Cronologia: {p.timeline.label || (p.timeline.order === null ? "no fim" : `ordem ${p.timeline.order}`)}</li>}
                {p.attachments.length > 0 && <li>{p.attachments.length === 1 ? "1 ilustração anexada" : `${p.attachments.length} ilustrações anexadas`}</li>}
            </ul>
        </div>
    )
}

function Side({ title, lines }: { title: string; lines: ReturnType<typeof diffLines> }) {
    return (
        <section aria-label={title} className="space-y-1 rounded-lg border border-white/10 p-3">
            <h5 className="text-xs font-semibold text-muted-foreground">{title}</h5>
            {lines.length ? (
                lines.map((line, i) => (
                    <p key={i} data-diff={line.type} className={cn("min-h-4 whitespace-pre-wrap", line.type === "added" && "rounded bg-emerald-500/15 text-emerald-200", line.type === "removed" && "rounded bg-red-500/15 text-red-200 line-through")}>
                        {line.text}
                    </p>
                ))
            ) : (
                <p className="text-xs text-muted-foreground">Sem texto</p>
            )}
        </section>
    )
}

export function ProposalActions({ item, proposal: p, review }: { item: AnalysisItem; proposal: WikiProposal; review: Review }) {
    const [confirm, setConfirm] = useState(false)
    const mode = p.current?.visibility ?? item.review!.visibility.mode
    const disabled = review.pending || !p.target
    const apply = (publish: boolean) => review.send({ kind: "apply", item: item.id, revision: item.review!.revision, entry: p.current?.revision ?? null, publish }, () => setConfirm(false))
    return (
        <>
            <Button size="sm" disabled={disabled} onClick={() => apply(false)}>
                Aprovar no rascunho
            </Button>
            {mode !== "master" && (
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => setConfirm(true)}>
                    Aprovar e publicar
                </Button>
            )}
            <ConfirmDialog
                open={confirm}
                onOpenChange={setConfirm}
                title="Aprovar e publicar no diário?"
                description={`“${p.current?.title ?? p.title}” fica visível para: ${JOURNAL_VISIBILITY_LABELS[mode]}.`}
                confirmLabel="Aprovar e publicar"
                pending={review.pending}
                onConfirm={() => apply(true)}
            >
                {p.current?.dirty && <p className="text-xs text-amber-300">A entrada tem outras alterações não publicadas, que vão ao ar junto.</p>}
                {item.review!.alerts.length > 0 && <p className="text-xs text-amber-300">A proposta tem alertas. Confira se o texto não revela um segredo.</p>}
            </ConfirmDialog>
        </>
    )
}

const NONE = "none"
export function ProposalForm({ c, analysis: a, proposal: p, pending, onSave, onCancel }: { c: Campaign; analysis: SessionAnalysis; proposal: WikiProposal; pending: boolean; onSave: (content: WikiEdit) => void; onCancel: () => void }) {
    const id = useId()
    const [form, setForm] = useState<WikiEdit>(() => ({ title: p.title, kind: p.kind as WikiEdit["kind"], text: p.text, status: p.status, aliases: p.aliases, relations: p.relations.map(({ name, label }) => ({ name, label })), timeline: p.timeline, attachments: p.attachments, mode: p.mode, target: p.target as WikiEdit["target"] }))
    const set = (next: Partial<WikiEdit>) => setForm((current) => ({ ...current, ...next }))
    const chosen = p.options.find((o) => o.id === form.target)
    const existing = !!chosen?.entry
    const kinds = wikiGroups[wikiGroupOf(p.kind) ?? WIKI_GROUPS[0]!].kinds as readonly JournalEntryKind[]
    const statuses = statusesOf(form.kind)
    const images = a.items.flatMap((item) => (item.group === "highlight" && item.image ? [{ item: item.id, title: item.content.title ?? "Ilustração", assetId: item.image.assetId }] : []))
    const invalid = !form.title.trim() || (existing && form.mode === "replace" && !form.text.trim()) || form.aliases.some((alias) => alias.name.trim().length < 2)
    return (
        <form
            className="space-y-3 text-sm"
            onSubmit={(e) => {
                e.preventDefault()
                onSave({ ...form, mode: existing ? form.mode : "append" })
            }}
        >
            <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1">
                    <span>Registro no diário</span>
                    <Select
                        value={form.target ?? NONE}
                        onValueChange={(value) => {
                            const option = p.options.find((o) => o.id === value)
                            const kind = (option?.kind ?? form.kind) as WikiEdit["kind"]
                            set({ target: (value === NONE ? null : value) as WikiEdit["target"], kind, status: form.status && (statusesOf(kind) as readonly string[]).includes(form.status) ? form.status : null })
                        }}
                    >
                        <SelectTrigger aria-label="Registro no diário">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={NONE}>Escolher depois</SelectItem>
                            <SelectItem value="new">Entrada nova</SelectItem>
                            {p.options.map((o) => (
                                <SelectItem key={o.id} value={o.id}>
                                    {o.title} ({JOURNAL_ENTRY_KIND_LABELS[o.kind]}
                                    {o.entry ? "" : ", sem entrada"})
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {!chosen && (
                    <div className="space-y-1">
                        <span>Tipo</span>
                        <Select value={form.kind} onValueChange={(value) => set({ kind: value as WikiEdit["kind"], status: null })}>
                            <SelectTrigger aria-label="Tipo da entrada">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {kinds.map((kind) => (
                                    <SelectItem key={kind} value={kind}>
                                        {JOURNAL_ENTRY_KIND_LABELS[kind]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}
            </div>
            <div className="space-y-1">
                <label htmlFor={`${id}-title`}>Título</label>
                <Input id={`${id}-title`} value={form.title} maxLength={JOURNAL_LIMITS.title} onChange={(e) => set({ title: e.target.value })} />
            </div>
            {existing && (
                <div role="group" aria-label="O que fazer com o texto atual">
                    <GlassSelector size="sm" layoutId={`${id}-mode`} options={[{ value: "append", label: "Acrescentar ao texto" }, { value: "replace", label: "Substituir o texto" }]} value={form.mode} onChange={(value) => set({ mode: value as WikiEdit["mode"] })} />
                </div>
            )}
            <div className="space-y-1">
                <label htmlFor={`${id}-text`}>{existing && form.mode === "append" ? "Texto a acrescentar" : "Texto"}</label>
                <Textarea id={`${id}-text`} rows={7} value={form.text} maxLength={JOURNAL_LIMITS.body} onChange={(e) => set({ text: e.target.value })} />
            </div>
            {statuses.length > 0 && (
                <div role="group" aria-label="Situação">
                    <GlassSelector className="max-w-full flex-wrap" size="sm" layoutId={`${id}-status`} options={[{ value: "", label: existing ? "Não mudar" : "Sem situação" }, ...statuses.map((status) => ({ value: status as string, label: JOURNAL_STATUS_LABELS[status] }))]} value={form.status ?? ""} onChange={(value) => set({ status: (value as string) || null })} />
                </div>
            )}
            <fieldset className="space-y-2">
                <legend>Apelidos</legend>
                {form.aliases.map((alias, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                        <Input className="h-8 max-w-64" aria-label={`Apelido ${i + 1}`} value={alias.name} maxLength={JOURNAL_LIMITS.alias} onChange={(e) => set({ aliases: form.aliases.map((other, at) => (at === i ? { ...other, name: e.target.value } : other)) })} />
                        <label className="flex items-center gap-2 text-xs">
                            <Checkbox checked={alias.secret} onCheckedChange={(secret) => set({ aliases: form.aliases.map((other, at) => (at === i ? { ...other, secret } : other)) })} aria-label={`Apelido ${i + 1} só para o mestre`} /> Só mestre
                        </label>
                        <Button type="button" size="icon" variant="ghost" aria-label={`Remover apelido ${i + 1}`} onClick={() => set({ aliases: form.aliases.filter((_, at) => at !== i) })}>
                            <X aria-hidden />
                        </Button>
                    </div>
                ))}
                {form.aliases.length < JOURNAL_LIMITS.aliases && (
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ aliases: [...form.aliases, { name: "", secret: true }] })}>
                        Adicionar apelido
                    </Button>
                )}
            </fieldset>
            {form.relations.length > 0 && (
                <fieldset className="space-y-2">
                    <legend>Relações</legend>
                    {form.relations.map((relation, i) => (
                        <div key={relation.name} className="flex flex-wrap items-center gap-2">
                            <span className="min-w-24">{relation.name}</span>
                            <Input className="h-8 max-w-48" aria-label={`Rótulo da relação com ${relation.name}`} value={relation.label} maxLength={JOURNAL_LIMITS.relationLabel} onChange={(e) => set({ relations: form.relations.map((other, at) => (at === i ? { ...other, label: e.target.value } : other)) })} />
                            <Button type="button" size="icon" variant="ghost" aria-label={`Remover relação com ${relation.name}`} onClick={() => set({ relations: form.relations.filter((_, at) => at !== i) })}>
                                <X aria-hidden />
                            </Button>
                        </div>
                    ))}
                </fieldset>
            )}
            <div className="space-y-2">
                <label className="flex items-center gap-2">
                    <Checkbox checked={!!form.timeline} onCheckedChange={(on) => set({ timeline: on ? { order: null, label: "" } : null })} aria-label="Mostrar na cronologia" /> Mostrar na cronologia
                </label>
                {form.timeline && (
                    <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                        <Input type="number" placeholder="Ordem (vazio = fim)" aria-label="Ordem na cronologia" value={form.timeline.order ?? ""} onChange={(e) => set({ timeline: { label: form.timeline!.label, order: e.target.value === "" ? null : Number.parseInt(e.target.value, 10) || 0 } })} />
                        <Input placeholder="Data ou marco (ex.: Dia 3, inverno)" aria-label="Data ou marco" value={form.timeline.label} maxLength={JOURNAL_LIMITS.timelineLabel} onChange={(e) => set({ timeline: { order: form.timeline!.order, label: e.target.value } })} />
                    </div>
                )}
            </div>
            {images.length > 0 && (
                <fieldset className="space-y-2">
                    <legend>Ilustrações da sessão</legend>
                    <div className="flex flex-wrap gap-2">
                        {images.map((image) => {
                            const on = form.attachments.includes(image.assetId)
                            return (
                                <button key={image.item} type="button" aria-pressed={on} aria-label={image.title} onClick={() => set({ attachments: on ? form.attachments.filter((asset) => asset !== image.assetId) : [...form.attachments, image.assetId] })} className={cn("overflow-hidden rounded-md border", on ? "border-primary ring-2 ring-primary/60" : "border-white/10")}>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={analysisImageUrl(c, a.recordingId, image.item, image.assetId, true)} alt="" loading="lazy" className="h-16 w-28 object-cover" />
                                </button>
                            )
                        })}
                    </div>
                </fieldset>
            )}
            <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={pending || invalid}>
                    Salvar edição
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}
