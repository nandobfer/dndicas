"use client"

import { useState, type ReactNode } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../../journal/constants"
import type { JournalMentionDto } from "../../../journal/types"
import { isSheet, STRUCTURE_KIND_LABELS, STRUCTURE_LIMITS as L, type StructureKind } from "../../../structure/constants"
import type { StructureItemDto } from "../../../structure/dto"
import type { StructureContent } from "../../../structure/types"
import { EDITABLE_FIELDS, STRUCTURE_FIELD_LABELS, textValue, titleOf, type ProposalForm } from "../../../structure/view"
import { EntryPicker } from "../../journal/EntryPicker"
import { JournalMarkdownEditor } from "../../journal/editor/JournalMarkdownEditor"
import { LevelsField } from "../timeline/PlanItemPanel"
import { Section } from "../timeline/timeline-ui"
import { ProposalMention, Segments, SegmentView } from "./ProposalText"
import { useProposalText, useStructure } from "./structure-context"

type FieldName = keyof StructureContent
const chip = "inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-xs text-white/85"
const remove = "grid size-5 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-8"
const ROUTE: readonly StructureKind[] = ["chapter", "milestone"]

/** Capítulo, marco ou arco da proposta: leva ao item. */
export function ProposalLink({ id }: { id: string }) {
    const { items, open } = useStructure()
    const item = items.get(id)
    if (!item) return <span className={chip}>Item removido</span>
    return (
        <button type="button" className={cn(chip, "outline-none hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/60")} onClick={() => open(id)}>
            <span className="text-white/50">{STRUCTURE_KIND_LABELS[item.kind]}</span> <span className="truncate">{titleOf(item)}</span>
        </button>
    )
}

export const list = (ids: readonly string[], render: (id: string) => ReactNode) =>
    ids.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
            {ids.map((id) => (
                <li key={id} className="max-w-full">
                    {render(id)}
                </li>
            ))}
        </ul>
    )

/** Valor de um campo, só para ler; vazio devolve `null`. */
function valueOf(field: FieldName, content: StructureContent): ReactNode {
    switch (field) {
        case "title":
            return content.title
        case "segments":
            return content.segments.length > 0 && <Segments segments={content.segments} />
        case "levels":
            return content.levels && (content.levels.from === content.levels.to ? `Nível ${content.levels.from}` : `Do nível ${content.levels.from} ao ${content.levels.to}`)
        case "parent":
            return content.parent && <ProposalLink id={content.parent} />
        case "arcs":
        case "requires":
            return list(content[field], (id) => <ProposalLink id={id} />)
        case "involved":
            return list(content.involved, (id) => <ProposalMention id={id} />)
        case "conditions":
        case "choices":
        case "consequences":
            return (
                content[field].length > 0 && (
                    <ul className="space-y-3">
                        {content[field].map((row) => (
                            <li key={row.id} className="space-y-1">
                                <SegmentView segment={row} />
                                {"target" in row && typeof row.target === "string" && (
                                    <span className="flex flex-wrap items-center gap-1 text-xs text-white/60">
                                        Leva a <ProposalLink id={row.target} />
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                )
            )
        case "motivation":
            return content.motivation && <SegmentView segment={content.motivation} />
        case "aliases":
            return content.aliases.join(", ")
        case "steps":
            return (
                content.steps.length > 0 && (
                    <ol className="list-decimal space-y-1 pl-5">
                        {content.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                        ))}
                    </ol>
                )
            )
        case "reward":
            return content.reward
        case "location":
            return content.location && <ProposalMention id={content.location} />
        case "relations":
            return (
                content.relations.length > 0 && (
                    <ul className="space-y-1">
                        {content.relations.map((row) => (
                            <li key={row.id} className="flex flex-wrap items-center gap-1">
                                <ProposalMention id={row.id} /> {row.label && <span className="text-white/65">{row.label}</span>}
                            </li>
                        ))}
                    </ul>
                )
            )
        case "order":
            return `${content.order + 1}º`
    }
}

export function ProposalContent({ item, content = item.content }: { item: StructureItemDto; content?: StructureContent }) {
    const [first, ...rest] = EDITABLE_FIELDS[item.kind].filter((field) => field !== "title").sort((a, b) => Number(b === "segments") - Number(a === "segments"))
    return (
        <div className="space-y-4">
            {first && <Segments segments={content.segments} />}
            {rest.map((field) => {
                const value = valueOf(field, content)
                return (
                    value && (
                        <Section key={field} title={STRUCTURE_FIELD_LABELS[field]}>
                            <div className="text-sm text-white/85">{value}</div>
                        </Section>
                    )
                )
            })}
        </div>
    )
}

/** Dois lados do que mudou, campo a campo. */
export function ProposalCompare({ fields, before, after, labels }: { fields: readonly FieldName[]; before: StructureContent; after: StructureContent; labels: readonly [string, string] }) {
    return (
        <div className="space-y-4">
            {fields.map((field) => (
                <section key={field} aria-label={STRUCTURE_FIELD_LABELS[field]} className="space-y-2">
                    <h5 className="text-xs font-semibold text-white/80">{STRUCTURE_FIELD_LABELS[field]}</h5>
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
                        {[before, after].map((content, side) => (
                            <div key={side} className={cn("min-w-0 space-y-1 rounded-lg border p-2 text-sm", side ? "border-primary/40 bg-primary/5" : "border-white/10 bg-white/[0.02]")}>
                                <p className="text-[11px] font-medium text-white/50">{labels[side]}</p>
                                {valueOf(field, content) || <p className="text-xs text-white/50">Vazio</p>}
                            </div>
                        ))}
                    </div>
                </section>
            ))}
        </div>
    )
}

/* ------------------------------------------------------------------ edição */

const PICK_KEYS: (keyof JournalMentionDto)[] = ["title"]
export const picker = "z-[10001] w-[max(var(--radix-popover-trigger-width),16rem)] max-w-[calc(100vw-1rem)]"

/** Fichas da proposta e registros da campanha. A busca na campanha acha também o que a proposta não cita. */
export function AddRecord({ exclude, kinds, onPick }: { exclude: readonly string[]; kinds?: readonly JournalEntryKind[]; onPick: (entry: JournalMentionDto) => void }) {
    const { campaignId, items, mentions } = useProposalText()
    const [searching, setSearching] = useState(false)
    const [wrong, setWrong] = useState(false)
    const allowed = (kind: JournalEntryKind) => !kinds || kinds.includes(kind)
    const own = mentions.filter((entry) => !exclude.includes(entry.id) && allowed(entry.kind) && items.get(entry.id)?.status !== "rejected")
    if (searching)
        return (
            <div className="space-y-1">
                <div className="flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                        <EntryPicker
                            campaignId={campaignId}
                            value={null}
                            exclude={[...exclude]}
                            placeholder="Buscar na campanha…"
                            onChange={(entry) => {
                                if (!entry) return
                                setWrong(!allowed(entry.kind))
                                if (!allowed(entry.kind)) return
                                setSearching(false)
                                onPick({ ...entry, status: null, portraitUrl: null })
                            }}
                        />
                    </div>
                    <Button type="button" size="icon" variant="ghost" aria-label="Fechar a busca" onClick={() => setSearching(false)}>
                        <X aria-hidden />
                    </Button>
                </div>
                {wrong && (
                    <p role="alert" className="text-xs text-amber-200">
                        Escolha um registro do tipo {kinds?.map((kind) => JOURNAL_ENTRY_KIND_LABELS[kind]).join(" ou ")}.
                    </p>
                )}
            </div>
        )
    return (
        <div className="flex flex-wrap gap-1.5">
            <SearchPicker
                modal
                items={own}
                getKey={(entry) => entry.id}
                searchKeys={PICK_KEYS}
                selectedKey={null}
                onPick={onPick}
                searchLabel="Buscar na proposta"
                listLabel="Registros da proposta"
                emptyText="Nada mais na proposta"
                emptySearchText="Nada encontrado"
                contentClassName={picker}
                renderItem={(entry) => (
                    <span className="min-w-0 truncate">
                        {entry.title} <span className="text-xs text-white/50">{JOURNAL_ENTRY_KIND_LABELS[entry.kind]}</span>
                    </span>
                )}
                trigger={
                    <Button type="button" size="sm" variant="ghost">
                        <Plus aria-hidden /> Da proposta
                    </Button>
                }
            />
            <Button type="button" size="sm" variant="ghost" onClick={() => setSearching(true)}>
                <Plus aria-hidden /> Da campanha
            </Button>
        </div>
    )
}

function AddItem({ kinds, exclude, label, onPick }: { kinds: readonly StructureKind[]; exclude: readonly string[]; label: string; onPick: (id: string) => void }) {
    const { dto } = useStructure()
    const options = dto.items.filter((item) => kinds.includes(item.kind) && item.status !== "rejected" && !exclude.includes(item.id))
    return (
        <SearchPicker
            modal
            items={options}
            getKey={(item) => item.id}
            searchKeys={["content.title"]}
            selectedKey={null}
            onPick={(item) => onPick(item.id)}
            searchLabel="Buscar na proposta"
            listLabel={label}
            emptyText="Nada mais na proposta"
            emptySearchText="Nada encontrado"
            contentClassName={picker}
            renderItem={(item) => (
                <span className="min-w-0 truncate">
                    {item.content.title} <span className="text-xs text-white/50">{STRUCTURE_KIND_LABELS[item.kind]}</span>
                </span>
            )}
            trigger={
                <Button type="button" size="sm" variant="ghost">
                    <Plus aria-hidden /> {label}
                </Button>
            }
        />
    )
}

export function Chips({ ids, nameOf, onRemove }: { ids: readonly string[]; nameOf: (id: string) => string; onRemove: (id: string) => void }) {
    return list(ids, (id) => (
        <span className={chip}>
            <span className="truncate">{nameOf(id)}</span>
            <button type="button" className={remove} aria-label={`Tirar ${nameOf(id)}`} onClick={() => onRemove(id)}>
                <X className="size-3" aria-hidden />
            </button>
        </span>
    ))
}

const CLAUSES = { conditions: "Condição", choices: "Alternativa", consequences: "Consequência" } as const
type FormClause = { id: string; text: string; target?: string | null }

/** Campos de um item, conforme o tipo. Os textos aceitam menções como no diário. */
export function ProposalFields({ item, form, picked, onChange }: { item: StructureItemDto; form: ProposalForm; picked: readonly JournalMentionDto[]; onChange: (change: ProposalForm, picked?: JournalMentionDto) => void }) {
    const { campaignId, dto, items, mentions, known } = useStructure()
    const { content } = item
    const fid = (field: string) => `proposal-${field}-${item.id}`
    const names = [...mentions, ...picked]
    const nameOf = (id: string) => known.get(id)?.title ?? picked.find((entry) => entry.id === id)?.title ?? items.get(id)?.content.title ?? "Item removido"
    const editor = (id: string, label: string, value: string, set: (text: string) => void, max: number = L.segment, compact = true) => <JournalMarkdownEditor campaignId={campaignId} id={fid(id)} label={label} value={value} maxLength={max} mentions={names} compact={compact} identify={false} onChange={set} />
    const render = (field: FieldName): ReactNode => {
        const label = STRUCTURE_FIELD_LABELS[field]
        switch (field) {
            case "title":
                return (
                    <Field id={fid(field)} label={isSheet(item.kind) ? "Nome" : "Título"}>
                        <Input id={fid(field)} value={form.title ?? content.title} maxLength={L.title} onChange={(event) => onChange({ title: event.target.value })} />
                    </Field>
                )
            case "segments":
                return editor(field, label, form.text ?? textValue(content.segments), (text) => onChange({ text }), L.segment * L.segments, false)
            case "levels":
                return <LevelsField id={fid(field)} value={form.levels === undefined ? content.levels : form.levels} editable onChange={(levels) => onChange({ levels })} />
            case "parent":
                return (
                    <Section title={label}>
                        <Select value={form.parent ?? content.parent ?? undefined} onValueChange={(parent) => onChange({ parent })}>
                            <SelectTrigger aria-label={label}>
                                <SelectValue placeholder="Escolha um capítulo" />
                            </SelectTrigger>
                            <SelectContent>
                                {dto.items
                                    .filter((other) => other.kind === "chapter" && other.status !== "rejected")
                                    .map((other) => (
                                        <SelectItem key={other.id} value={other.id}>
                                            {other.content.title}
                                        </SelectItem>
                                    ))}
                            </SelectContent>
                        </Select>
                    </Section>
                )
            case "arcs":
            case "requires": {
                const ids = form[field] ?? content[field]
                return (
                    <Section title={label}>
                        <Chips ids={ids} nameOf={nameOf} onRemove={(id) => onChange({ [field]: ids.filter((other) => other !== id) })} />
                        <AddItem kinds={field === "arcs" ? ["arc"] : ["milestone"]} exclude={[item.id, ...ids]} label={field === "arcs" ? "Arco" : "Marco"} onPick={(id) => onChange({ [field]: [...ids, id] })} />
                    </Section>
                )
            }
            case "involved": {
                const ids = form.involved ?? content.involved
                return (
                    <Section title={label}>
                        <Chips ids={ids} nameOf={nameOf} onRemove={(id) => onChange({ involved: ids.filter((other) => other !== id) })} />
                        {ids.length < L.involved && <AddRecord exclude={ids} onPick={(entry) => onChange({ involved: [...ids, entry.id] }, entry)} />}
                    </Section>
                )
            }
            case "conditions":
            case "choices":
            case "consequences": {
                const rows: readonly FormClause[] = form[field] ?? content[field].map((row) => ({ id: row.id, text: row.text, ...("target" in row ? { target: row.target as string | null } : {}) }))
                const set = (next: readonly FormClause[]) => onChange({ [field]: next })
                const put = (id: string, change: Partial<FormClause>) => set(rows.map((row) => (row.id === id ? { ...row, ...change } : row)))
                return (
                    <Section title={label}>
                        <ol className="space-y-2">
                            {rows.map((row, i) => (
                                <li key={row.id} className="space-y-2 rounded-lg border border-white/10 p-2">
                                    {editor(row.id, `${CLAUSES[field]} ${i + 1}`, row.text, (text) => put(row.id, { text }))}
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {field === "choices" && (row.target ? <Chips ids={[row.target]} nameOf={nameOf} onRemove={() => put(row.id, { target: null })} /> : <AddItem kinds={ROUTE} exclude={[item.id]} label="Leva a…" onPick={(target) => put(row.id, { target })} />)}
                                        <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Remover ${CLAUSES[field].toLowerCase()} ${i + 1}`} onClick={() => set(rows.filter((other) => other !== row))}>
                                            Remover
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ol>
                        {rows.length < L.clauses && (
                            <Button type="button" size="sm" variant="outline" onClick={() => set([...rows, { id: randomId(), text: "", ...(field === "choices" ? { target: null } : {}) }])}>
                                <Plus aria-hidden /> {CLAUSES[field]}
                            </Button>
                        )}
                    </Section>
                )
            }
            case "motivation":
                return editor(field, label, form.motivation ?? content.motivation?.text ?? "", (motivation) => onChange({ motivation }), 1000)
            case "aliases":
            case "steps":
                return (
                    <Field id={fid(field)} label={`${label} (um por linha)`}>
                        <Textarea id={fid(field)} rows={field === "steps" ? 4 : 2} value={form[field] ?? content[field].join("\n")} onChange={(event) => onChange({ [field]: event.target.value })} />
                    </Field>
                )
            case "reward":
                return (
                    <Field id={fid(field)} label={label}>
                        <Textarea id={fid(field)} rows={2} maxLength={1000} value={form.reward ?? content.reward} onChange={(event) => onChange({ reward: event.target.value })} />
                    </Field>
                )
            case "location": {
                const location = form.location === undefined ? content.location : form.location
                return <Section title={label}>{location ? <Chips ids={[location]} nameOf={nameOf} onRemove={() => onChange({ location: null })} /> : <AddRecord exclude={[item.id]} kinds={["location"]} onPick={(entry) => onChange({ location: entry.id }, entry)} />}</Section>
            }
            case "relations": {
                const rows = form.relations ?? content.relations
                return (
                    <Section title={label}>
                        <ul className="space-y-1.5">
                            {rows.map((row) => (
                                <li key={row.id} className="flex flex-wrap items-center gap-1.5">
                                    <Chips ids={[row.id]} nameOf={nameOf} onRemove={() => onChange({ relations: rows.filter((other) => other !== row) })} />
                                    <Input className="h-8 min-w-32 flex-1 text-xs" value={row.label} maxLength={80} placeholder="Ex.: aliado, irmã, dono" aria-label={`Relação com ${nameOf(row.id)}`} onChange={(event) => onChange({ relations: rows.map((other) => (other === row ? { ...row, label: event.target.value } : other)) })} />
                                </li>
                            ))}
                        </ul>
                        {rows.length < L.relations && <AddRecord exclude={[item.id, ...rows.map((row) => row.id)]} onPick={(entry) => onChange({ relations: [...rows, { id: entry.id, label: "" }] }, entry)} />}
                    </Section>
                )
            }
            case "order":
                return null
        }
    }
    return (
        <>
            {EDITABLE_FIELDS[item.kind].map((field) => (
                <div key={field}>{render(field)}</div>
            ))}
        </>
    )
}
