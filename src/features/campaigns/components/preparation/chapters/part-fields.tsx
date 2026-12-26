"use client"

import type { ReactNode } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { randomId } from "@/lib/random-id"
import { CHAPTER_LIMITS, CHAPTER_PART_LABELS, isCast } from "../../../chapters/constants"
import type { ChapterPartDto } from "../../../chapters/dto"
import type { PartEdit } from "../../../chapters/schema"
import { isEssentialPart } from "../../../chapters/timing"
import type { PartContent } from "../../../chapters/types"
import { durationText, fieldLabel, fieldsOf, isShared, partKindLabel, partTitle, type PartField, type PartForm } from "../../../chapters/view"
import { QUEST_SCOPE_LABELS, QUEST_SCOPES } from "../../../journal/details"
import type { JournalMentionDto } from "../../../journal/types"
import { PLAN_KIND_LABELS, PLAN_LIMITS } from "../../../plan/constants"
import { STRUCTURE_LIMITS } from "../../../structure/constants"
import { STRUCTURE_FIELD_LABELS } from "../../../structure/view"
import { JournalMarkdownEditor } from "../../journal/editor/JournalMarkdownEditor"
import { ProposalMention, Segments, SegmentView } from "../structure/ProposalText"
import { AddRecord, Chips, CompareFields, ContentFields, list, valueOf, type FieldOption } from "../structure/proposal-fields"
import { useProposalText } from "../structure/structure-context"
import { useTimeline } from "../timeline/timeline-context"
import { Section } from "../timeline/timeline-ui"
import { useChapter } from "./chapter-context"

const chip = "inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-xs text-white/85 outline-none hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/60"

/** Uma parte da proposta abre aqui; um item de fora do capítulo abre na linha do tempo. */
export function PartLink({ id }: { id: string }) {
    const { parts, open, showItem } = useChapter()
    const { tree } = useTimeline()
    const part = parts.get(id)
    const node = tree.byId.get(id)
    if (!part && !node) return <span className={chip}>Item removido</span>
    return (
        <button type="button" className={chip} onClick={() => (part ? open(id) : showItem(id))}>
            <span className="text-white/50">{part ? partKindLabel(part) : PLAN_KIND_LABELS[node!.kind]}</span> <span className="truncate">{part ? partTitle(part) : node!.title}</span>
        </button>
    )
}
const link = (id: string) => <PartLink id={id} />

function partValue(field: PartField, content: PartContent): ReactNode {
    if (isShared(field)) return valueOf(field, content, link)
    switch (field) {
        case "ways":
            return (
                content.ways.length > 0 && (
                    <ul className="space-y-3">
                        {content.ways.map((way) => (
                            <li key={way.id} className="space-y-1">
                                <SegmentView segment={way} />
                                {way.entry && (
                                    <span className="flex flex-wrap items-center gap-1 text-xs text-white/60">
                                        Por meio de <ProposalMention id={way.entry} />
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                )
            )
        case "entry":
            return content.entry && <ProposalMention id={content.entry} />
        case "minutes":
            return content.minutes && `Cerca de ${durationText(content.minutes)}`
        case "required":
            return content.required === undefined ? null : content.required ? "Essencial" : "Se der tempo"
        case "scope":
            return content.scope && QUEST_SCOPE_LABELS[content.scope]
        case "participants":
            return list(content.participants, (id) => <ProposalMention id={id} />)
        default:
            return null
    }
}

export function PartContentView({ part, timed }: { part: ChapterPartDto; timed: boolean }) {
    return (
        <div className="space-y-4">
            <Segments segments={part.content.segments} />
            {fieldsOf(part, timed)
                .filter((field) => field !== "title" && field !== "segments")
                .map((field) => {
                    const value = partValue(field, part.content)
                    return (
                        value && (
                            <Section key={field} title={fieldLabel(field, part)}>
                                <div className="text-sm text-white/85">{value}</div>
                            </Section>
                        )
                    )
                })}
        </div>
    )
}

export function PartCompare({ part, fields, before, after, labels }: { part: ChapterPartDto; fields: readonly PartField[]; before: PartContent; after: PartContent; labels: readonly [string, string] }) {
    return <CompareFields rows={fields.map((field) => ({ label: fieldLabel(field, part), sides: [partValue(field, before), partValue(field, after)] }))} labels={labels} />
}

export const PRIORITIES = [
    { value: "yes" as const, label: "Essencial" },
    { value: "no" as const, label: "Se der tempo" },
]
type WayRow = NonNullable<PartEdit["ways"]>[number]

/** Os campos de uma parte: os da estruturação e os que só a preparação de um capítulo tem. */
export function PartFields({ part, timed, form, picked, onChange }: { part: ChapterPartDto; timed: boolean; form: PartForm; picked: readonly JournalMentionDto[]; onChange: (change: PartForm, picked?: JournalMentionDto) => void }) {
    const { dto } = useChapter()
    const { tree } = useTimeline()
    const { campaignId, mentions, known } = useProposalText()
    const { content } = part
    const own = (test: (other: ChapterPartDto) => boolean) => dto.parts.flatMap((other): FieldOption[] => (other.id !== part.id && other.status !== "rejected" && test(other) ? [{ id: other.id, title: partTitle(other), kind: partKindLabel(other) }] : []))
    const nodes = (...kinds: string[]) => tree.sequence.flatMap((node): FieldOption[] => (kinds.includes(node.kind) && !dto.parts.some((other) => other.id === node.id) ? [{ id: node.id, title: node.title, kind: PLAN_KIND_LABELS[node.kind] }] : []))
    const situations = own((other) => other.section === "situation")
    const milestones = own((other) => other.kind === "milestone")
    const options = { parent: situations, arcs: [], requires: part.kind === "milestone" ? [...milestones, ...nodes("milestone")] : situations, targets: [...milestones, ...nodes("milestone", "chapter")] }
    const nameOf = (id: string) => known.get(id)?.title ?? picked.find((entry) => entry.id === id)?.title ?? "Registro removido"
    const labels = { ...STRUCTURE_FIELD_LABELS, parent: fieldLabel("parent", part) }
    const fid = (field: string) => `part-${field}-${part.id}`

    const ownField = (field: Exclude<PartField, keyof typeof STRUCTURE_FIELD_LABELS>): ReactNode => {
        const label = fieldLabel(field, part)
        switch (field) {
            case "ways": {
                const rows: readonly WayRow[] = form.ways ?? content.ways.map(({ id, text, entry }) => ({ id, text, entry }))
                const put = (id: string, change: Partial<WayRow>, entry?: JournalMentionDto) => onChange({ ways: rows.map((row) => (row.id === id ? { ...row, ...change } : row)) }, entry)
                const one = part.section === "revelation" ? "Forma" : "Abordagem"
                return (
                    <Section title={label} hint={part.section === "revelation" ? "Deixe pelo menos dois caminhos que não dependam da mesma pista." : undefined}>
                        <ol className="space-y-2">
                            {rows.map((row, i) => (
                                <li key={row.id} className="space-y-2 rounded-lg border border-white/10 p-2">
                                    <JournalMarkdownEditor campaignId={campaignId} id={fid(row.id)} label={`${one} ${i + 1}`} value={row.text} maxLength={PLAN_LIMITS.way} mentions={[...mentions, ...picked]} compact identify={false} onChange={(text) => put(row.id, { text })} />
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {row.entry ? <Chips ids={[row.entry]} nameOf={nameOf} onRemove={() => put(row.id, { entry: null })} /> : <AddRecord exclude={[part.id]} onPick={(entry) => put(row.id, { entry: entry.id }, entry)} />}
                                        <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Remover ${one.toLowerCase()} ${i + 1}`} onClick={() => onChange({ ways: rows.filter((other) => other !== row) })}>
                                            Remover
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ol>
                        {rows.length < PLAN_LIMITS.ways && (
                            <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ways: [...rows, { id: randomId(), text: "", entry: null }] })}>
                                <Plus aria-hidden /> {one}
                            </Button>
                        )}
                    </Section>
                )
            }
            case "entry": {
                const entry = form.entry === undefined ? content.entry : form.entry
                return <Section title={label}>{entry ? <Chips ids={[entry]} nameOf={nameOf} onRemove={() => onChange({ entry: null })} /> : <AddRecord exclude={[part.id]} onPick={(picked) => onChange({ entry: picked.id }, picked)} />}</Section>
            }
            case "minutes":
                return (
                    <Field id={fid(field)} label={`${label} (minutos, em ritmo normal)`}>
                        <Input id={fid(field)} type="number" inputMode="numeric" min={5} max={CHAPTER_LIMITS.minutes.max} step={5} className="w-28" value={(form.minutes === undefined ? content.minutes : form.minutes) ?? ""} onChange={(event) => onChange({ minutes: event.target.value ? Math.trunc(Number(event.target.value)) : null })} />
                    </Field>
                )
            case "required": {
                const fixed = isEssentialPart(content)
                return (
                    <Section title={label} hint={fixed ? "Sem este momento a aventura não começa ou não termina: ele é sempre essencial." : undefined}>
                        <OptionTabs aria-label={label} size="sm" disabled={fixed} value={(form.required ?? content.required) ? "yes" : "no"} options={PRIORITIES} onChange={(value) => onChange({ required: value === "yes" })} />
                    </Section>
                )
            }
            case "scope":
                return (
                    <Section title={label}>
                        <OptionTabs aria-label={label} size="sm" value={(form.scope === undefined ? content.scope : form.scope) ?? "none"} options={[...QUEST_SCOPES.map((scope) => ({ value: scope as string, label: QUEST_SCOPE_LABELS[scope] })), { value: "none", label: "Não dizer" }]} onChange={(scope) => onChange({ scope: QUEST_SCOPES.find((value) => value === scope) ?? null })} />
                    </Section>
                )
            case "participants": {
                const ids = form.participants ?? content.participants
                return (
                    <Section title={label}>
                        <Chips ids={ids} nameOf={nameOf} onRemove={(id) => onChange({ participants: ids.filter((other) => other !== id) })} />
                        {ids.length < STRUCTURE_LIMITS.involved && <AddRecord exclude={[part.id, ...ids]} onPick={(entry) => onChange({ participants: [...ids, entry.id] }, entry)} />}
                    </Section>
                )
            }
        }
    }
    return (
        <>
            {fieldsOf(part, timed).map((field) => (
                <div key={field}>
                    {isShared(field) ? <ContentFields id={part.id} fields={[field]} titleLabel={isCast(part.kind) ? "Nome" : "Título"} labels={labels} content={content} form={form} picked={picked} options={options} onChange={onChange} /> : ownField(field as Exclude<PartField, keyof typeof STRUCTURE_FIELD_LABELS>)}
                </div>
            ))}
        </>
    )
}

/** Nome por extenso de uma parte, para listas e confirmações. */
export const partName = (part: ChapterPartDto) => (part.content.title ? `${part.kind === "block" ? partKindLabel(part) : CHAPTER_PART_LABELS[part.kind]}: ${part.content.title}` : partTitle(part))
