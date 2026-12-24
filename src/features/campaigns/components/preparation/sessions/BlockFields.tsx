"use client"

import { useState, type ReactNode } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import type { JournalCatalogKind } from "../../../journal/constants"
import type { JournalMentionDto } from "../../../journal/types"
import { PLAN_LIMITS } from "../../../plan/constants"
import { ENCOUNTER_TYPES, PREP_LIMITS as L, SCENE_TYPE_LABELS, SCENE_TYPES, type EncounterType, type SceneType } from "../../../session-prep/constants"
import { REWARD_TYPE_LABELS, REWARD_TYPES, type RewardType } from "../../../rewards/constants"
import { hasCoins } from "../../../rewards/rules"
import type { PrepContent, PrepRef } from "../../../session-prep/schema"
import { fieldsOf, fieldValue, withField } from "../../../session-prep/types"
import { catalogKey } from "../../../session-prep/view"
import { CatalogPicker } from "../../journal/CatalogPicker"
import { EntryPicker } from "../../journal/EntryPicker"
import { CoinFields } from "../../rewards/CoinFields"
import { JournalMarkdownEditor } from "../../journal/editor/JournalMarkdownEditor"
import type { Known } from "./BlockText"
import { RefBadge } from "./BlockText"

export interface Learned {
    entry?: JournalMentionDto
    name?: { key: string; name: string }
}
interface Props {
    id: string
    content: PrepContent
    known: Known
    /** O mestre escolheu algo que o roteiro salvo não cita: o nome vai junto. */
    onChange: (content: PrepContent, learned?: Learned) => void
    /** Ele citou alguém no texto. */
    onMention: (entry: JournalMentionDto) => void
    /** Inserir imagens abre uma janela; onde ela não caberia (no chat), fica de fora. */
    images?: boolean
}

/** Escolhe a quem o trecho se refere: alguém desta campanha ou uma definição do catálogo. */
function RefField({ label, name, value, catalog, known, onChange }: { label: string; name: string; value: PrepRef | null; catalog: JournalCatalogKind | null; known: Known; onChange: (value: PrepRef | null, learned?: Learned & { title?: string }) => void }) {
    const { campaignId } = known
    const [picking, setPicking] = useState<"entry" | "catalog" | null>(null)
    if (value)
        return (
            <div className="flex flex-wrap items-center gap-1.5">
                <RefBadge name={name} value={value} known={known} />
                <Button type="button" size="sm" variant="ghost" aria-label={`Desligar ${name || label}`} onClick={() => onChange(null)}>
                    <X aria-hidden /> Desligar
                </Button>
            </div>
        )
    if (!picking)
        return (
            <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant="ghost" onClick={() => setPicking("entry")}>
                    <Plus aria-hidden /> Da campanha
                </Button>
                {catalog && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setPicking("catalog")}>
                        <Plus aria-hidden /> Do catálogo
                    </Button>
                )}
            </div>
        )
    return (
        <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
                {picking === "entry" ? (
                    <EntryPicker
                        campaignId={campaignId}
                        value={null}
                        placeholder="Buscar na campanha…"
                        onChange={(entry) => {
                            if (!entry) return
                            setPicking(null)
                            onChange({ type: "entry", id: entry.id }, { entry: { ...entry, status: null, portraitUrl: null }, title: entry.title })
                        }}
                    />
                ) : (
                    <CatalogPicker
                        kind={catalog!}
                        value={null}
                        onChange={(row) => {
                            if (!row) return
                            setPicking(null)
                            const ref = { type: "catalog", kind: catalog!, id: row.id } as const
                            onChange(ref, { name: { key: catalogKey(ref), name: row.name ?? "" }, title: row.name ?? "" })
                        }}
                    />
                )}
            </div>
            <Button type="button" size="icon" variant="ghost" aria-label="Fechar a busca" onClick={() => setPicking(null)}>
                <X aria-hidden />
            </Button>
        </div>
    )
}

function Row({ label, onRemove, children }: { label: string; onRemove: () => void; children: ReactNode }) {
    return (
        <li role="group" aria-label={label} className="flex items-start gap-1 rounded-xl border border-white/10 p-2">
            <div className="min-w-0 flex-1 space-y-2">{children}</div>
            <Button type="button" size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Tirar ${label.toLowerCase()}`} onClick={onRemove}>
                <X aria-hidden />
            </Button>
        </li>
    )
}

function Rows<T extends { id: string }>({ title, add, rows, max, create, onChange, children }: { title: string; add: string; rows: readonly T[]; max: number; create: () => T; onChange: (rows: T[]) => void; children: (row: T, put: (change: Partial<T>) => void, index: number) => ReactNode }) {
    return (
        <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-white/80">{title}</legend>
            <ul className="space-y-2">
                {rows.map((row, i) => (
                    <Row key={row.id} label={`${title} ${i + 1}`} onRemove={() => onChange(rows.filter((other) => other.id !== row.id))}>
                        {children(row, (change) => onChange(rows.map((other) => (other.id === row.id ? { ...other, ...change } : other))), i)}
                    </Row>
                ))}
            </ul>
            {rows.length < max && (
                <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, create()])}>
                    <Plus aria-hidden /> {add}
                </Button>
            )}
        </fieldset>
    )
}

const NOWHERE = "none"
const amount = (value: string) => Math.min(L.count, Math.max(1, Math.trunc(Number(value)) || 1))
const CountInput = ({ name, value, onChange }: { name: string; value: number; onChange: (count: number) => void }) => <Input type="number" inputMode="numeric" min={1} max={L.count} className="w-20 shrink-0" aria-label={`Quantidade de ${name || "sem nome"}`} value={value} onChange={(event) => onChange(amount(event.target.value))} />

/** Campos de um trecho, conforme o tipo. Os textos aceitam menções e blocos como no diário. */
export function BlockFields({ id, content, known, onChange, onMention, images = true }: Props) {
    const { campaignId } = known
    const fid = (field: string) => `script-${field}-${id}`
    const editor = (key: string, label: string, value: string, set: (text: string) => void, max: number, compact: boolean) => (
        <JournalMarkdownEditor key={key} campaignId={campaignId} id={fid(key)} label={label} value={value} maxLength={max} mentions={known.entries} images={known.images} catalogImages={known.catalogImages} entryBlocks={images && "images"} compact={compact} identify={false} onChange={set} onMention={onMention} />
    )
    const single = fieldsOf(content.kind).length === 1
    const named = !("ref" in content)
    return (
        <div className="space-y-4">
            <Field id={fid("title")} label={named ? "Título (opcional)" : "Nome"}>
                <Input id={fid("title")} value={content.title} maxLength={L.title} onChange={(event) => onChange({ ...content, title: event.target.value })} />
            </Field>
            {(content.kind === "npc" || content.kind === "clue" || content.kind === "encounter") && (
                <div className="space-y-1">
                    <span className="text-xs font-semibold text-white/80">Quem ou o que é</span>
                    <RefField label="Quem ou o que é" name={content.title} value={content.ref} catalog={content.kind === "npc" ? "monster" : null} known={known} onChange={(ref, learned) => onChange({ ...content, ref, title: content.title.trim() || !learned?.title ? content.title : learned.title.slice(0, L.title) }, learned)} />
                </div>
            )}
            {content.kind === "pace" && (
                <>
                    <OptionTabs<SceneType> aria-label="Tipo de cena" className="flex-wrap" size="sm" value={content.type} options={SCENE_TYPES.map((value) => ({ value, label: SCENE_TYPE_LABELS[value] }))} onChange={(type) => onChange({ ...content, type })} />
                    <OptionTabs<"yes" | "no"> aria-label="Importância da cena" size="sm" value={content.required ? "yes" : "no"} options={[{ value: "yes", label: "Obrigatória" }, { value: "no", label: "Opcional" }]} onChange={(value) => onChange({ ...content, required: value === "yes" })} />
                    <Field id={fid("minutes")} label="Duração em minutos">
                        <Input id={fid("minutes")} type="number" inputMode="numeric" min={1} max={PLAN_LIMITS.minutes} className="w-32" value={content.minutes ?? ""} onChange={(event) => onChange({ ...content, minutes: event.target.value ? Math.min(PLAN_LIMITS.minutes, Math.max(1, Math.trunc(Number(event.target.value)) || 1)) : null })} />
                    </Field>
                </>
            )}
            {content.kind === "clue" && (
                <div className="flex items-center gap-2">
                    <Checkbox id={fid("important")} checked={content.important} onCheckedChange={(value) => onChange({ ...content, important: value === true })} />
                    <Label htmlFor={fid("important")}>O grupo precisa desta informação para seguir</Label>
                </div>
            )}
            {content.kind === "encounter" && (
                <>
                    <OptionTabs<EncounterType> aria-label="Tipo de encontro" className="flex-wrap" size="sm" value={content.type} options={ENCOUNTER_TYPES.map((value) => ({ value, label: SCENE_TYPE_LABELS[value] }))} onChange={(type) => onChange({ ...content, type })} />
                    <Rows title="Participante" add="Participante" rows={content.participants} max={L.participants} create={() => ({ id: randomId(), name: "", ref: null, count: 1, role: "" })} onChange={(participants) => onChange({ ...content, participants })}>
                        {(person, _put, i) => {
                            const set = (change: Partial<typeof person>, learned?: Learned) => onChange({ ...content, participants: content.participants.map((row) => (row.id === person.id ? { ...row, ...change } : row)) }, learned)
                            return (
                                <>
                                    <div className="flex gap-2">
                                        <CountInput name={person.name} value={person.count} onChange={(count) => set({ count })} />
                                        <Input aria-label={`Nome do participante ${i + 1}`} placeholder="Nome" maxLength={L.title} value={person.name} onChange={(event) => set({ name: event.target.value })} />
                                    </div>
                                    <RefField label={`Quem é o participante ${i + 1}`} name={person.name} value={person.ref} catalog="monster" known={known} onChange={(ref, learned) => set({ ref, name: person.name.trim() || !learned?.title ? person.name : learned.title.slice(0, L.title) }, learned)} />
                                    <Input aria-label={`Papel do participante ${i + 1}`} placeholder="Papel no encontro" maxLength={L.row} value={person.role} onChange={(event) => set({ role: event.target.value })} />
                                </>
                            )
                        }}
                    </Rows>
                </>
            )}
            {fieldsOf(content.kind).map(({ key, label }) => editor(key, label, fieldValue(content, key), (text) => onChange(withField(content, key, text)), single ? L.text : L.field, !single))}
            {content.kind === "clue" && (
                <Rows title="Forma de descobrir" add="Forma de descobrir" rows={content.ways} max={L.ways} create={() => ({ id: randomId(), text: "", source: null, sceneId: null })} onChange={(ways) => onChange({ ...content, ways })}>
                    {(way, put, i) => (
                        <>
                            {editor(`way-${way.id}`, `Forma ${i + 1}`, way.text, (text) => put({ text }), L.row, true)}
                            <RefField label={`Quem ou o que leva à pista ${i + 1}`} name="" value={way.source} catalog={null} known={known} onChange={(source, learned) => onChange({ ...content, ways: content.ways.map((row) => (row.id === way.id ? { ...row, source } : row)) }, learned)} />
                            <Select value={way.sceneId ?? NOWHERE} onValueChange={(value) => put({ sceneId: value === NOWHERE ? null : value })}>
                                <SelectTrigger aria-label={`Cena da forma ${i + 1}`}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={NOWHERE}>Em qualquer cena</SelectItem>
                                    {known.scenes.map((scene) => (
                                        <SelectItem key={scene.id} value={scene.id}>
                                            {scene.title}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </>
                    )}
                </Rows>
            )}
            {content.kind === "encounter" && (
                <Rows title="Teste" add="Teste" rows={content.checks} max={L.checks} create={() => ({ id: randomId(), text: "" })} onChange={(checks) => onChange({ ...content, checks })}>
                    {(check, put, i) => editor(`check-${check.id}`, `Teste ${i + 1}`, check.text, (text) => put({ text }), L.row, true)}
                </Rows>
            )}
            {content.kind === "reward" && <CoinFields label="Moedas para o grupo" value={content.coins ?? null} onChange={(coins) => onChange({ ...content, coins: hasCoins(coins) ? coins : undefined })} />}
            {content.kind === "reward" && (
                <Rows title="Prêmio" add="Prêmio" rows={content.items} max={L.items} create={() => ({ id: randomId(), name: "", ref: null, count: 1, type: "treasure" as RewardType })} onChange={(items) => onChange({ ...content, items })}>
                    {(item, put, i) => (
                        <>
                            <OptionTabs<RewardType> aria-label={`Tipo do item ${i + 1}`} className="flex-wrap" size="xs" value={item.type ?? "treasure"} options={REWARD_TYPES.map((value) => ({ value, label: REWARD_TYPE_LABELS[value] }))} onChange={(type) => put({ type, ...(type === "document" || type === "narrative" ? { count: 1 } : {}) })} />
                            <div className="flex gap-2">
                                {item.type !== "document" && item.type !== "narrative" && <CountInput name={item.name} value={item.count} onChange={(count) => put({ count })} />}
                                <Input aria-label={`Nome do item ${i + 1}`} placeholder="Nome" maxLength={L.title} value={item.name} onChange={(event) => put({ name: event.target.value })} />
                            </div>
                            <RefField label={`O que é o item ${i + 1}`} name={item.name} value={item.ref} catalog={item.type === "document" || item.type === "narrative" ? null : "item"} known={known} onChange={(ref, learned) => onChange({ ...content, items: content.items.map((row) => (row.id === item.id ? { ...row, ref, name: row.name.trim() || !learned?.title ? row.name : learned.title.slice(0, L.title) } : row)) }, learned)} />
                        </>
                    )}
                </Rows>
            )}
        </div>
    )
}
