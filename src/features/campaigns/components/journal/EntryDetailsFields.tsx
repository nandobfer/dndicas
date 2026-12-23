"use client"

import { useState, type ReactNode } from "react"
import { Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Checkbox } from "@/core/ui/checkbox"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { MentionChip } from "@/features/rules/components/mention-badge"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../journal/constants"
import { canShareDetail, DETAIL_TARGET_KINDS, detailFieldsOf, JOURNAL_DETAIL_LABELS, JOURNAL_DETAIL_LIMITS as L, QUEST_SCOPE_LABELS, QUEST_SCOPES, type JournalDetailField, type JournalDetails, type QuestScope } from "../../journal/details"
import type { CarriedMention } from "../../journal/entity-visuals"
import type { JournalMentionDto } from "../../journal/types"
import { useMapSearch } from "../../hooks/useJournalMentions"
import { CatalogPicker } from "./CatalogPicker"
import { SearchFailure } from "./editor/MentionOption"
import { CatalogMentionBadge } from "./entity/CatalogMentionBadge"
import { useJournalMentions } from "./entity/entity-context"
import { JournalMentionBadge } from "./entity/JournalMentionBadge"
import { MentionDrop, MentionField } from "./MentionField"

const MONSTER = "Monstro"
const kindNames = (kinds: readonly JournalEntryKind[]) => new Intl.ListFormat("pt-BR", { type: "disjunction" }).format(kinds.map((kind) => JOURNAL_ENTRY_KIND_LABELS[kind].toLowerCase()))

interface Props {
    campaignId: string
    kind: JournalEntryKind
    /** A própria entrada, que não pode citar a si mesma. */
    self?: string
    value: JournalDetails
    onChange: (change: Partial<JournalDetails>) => void
    onMention: (mention: JournalMentionDto) => void
    /** Nome dos monstros já escolhidos. */
    monsters?: Record<string, string>
    mapName: string | null
}

function MapField({ campaignId, value, name, onChange }: { campaignId: string; value: string | null; name: string | null; onChange: (id: string | null) => void }) {
    const [term, setTerm] = useState("")
    const [open, setOpen] = useState(false)
    const [picked, setPicked] = useState<{ id: string; name: string } | null>(null)
    const maps = useMapSearch(campaignId, term, open && !value)
    if (value) {
        const shown = picked?.id === value ? picked.name : name
        return (
            <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 px-2 py-0.5 text-xs text-white/80">
                <span className="min-w-0 break-words">{shown ?? "Mapa arquivado"}</span>
                <button type="button" className="rounded-full p-0.5 hover:bg-white/10" onClick={() => onChange(null)} aria-label="Remover o mapa">
                    <X className="size-3" aria-hidden />
                </button>
            </span>
        )
    }
    return (
        <div className="space-y-1" onFocus={() => setOpen(true)} onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
            <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Busque um mapa da campanha…" aria-label="Mapa da campanha" maxLength={100} />
            {open && maps.isError && <SearchFailure onRetry={() => void maps.refetch()}>Não foi possível carregar os mapas.</SearchFailure>}
            {open && maps.data && (
                <ul className="max-h-40 overflow-auto rounded-lg border border-white/10 p-1 glass-scrollbar" aria-label="Mapas encontrados">
                    {!maps.data.length && <li className="px-2 py-1.5 text-xs text-white/50">Nenhum mapa encontrado.</li>}
                    {maps.data.map((map) => (
                        <li key={map.id}>
                            <button
                                type="button"
                                className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-white/[0.07] pointer-coarse:min-h-11"
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => {
                                    setPicked(map)
                                    onChange(map.id)
                                }}
                            >
                                {map.name}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

/** Detalhes que o tipo da entrada pede. Cada um nasce só do mestre e é liberado campo a campo. */
export function EntryDetailsFields({ campaignId, kind, self, value, onChange, onMention, monsters, mapName }: Props) {
    const mentions = useJournalMentions()
    const [names, setNames] = useState<Record<string, string>>(monsters ?? {})
    const fields = detailFieldsOf(kind)
    if (!fields.length) return null

    const badge = (id: string) => {
        const mention = mentions?.find(id)
        return <JournalMentionBadge campaignId={campaignId} id={id} kind={mention?.kind ?? null} label={mention?.title ?? "Registro removido"} />
    }
    const exclude = self ? [self] : []

    const text = (field: "bond" | "motivation" | "roleplay" | "reward") => <Textarea id={`journal-detail-${field}`} rows={2} maxLength={L.text} value={value[field]} onChange={(event) => onChange({ [field]: event.target.value })} />

    /** Campo que guarda uma única entrada. */
    const reference = (field: "location" | "holder") => {
        const kinds: readonly JournalEntryKind[] = DETAIL_TARGET_KINDS[field]
        const pick = (mention: JournalMentionDto) => {
            onMention(mention)
            onChange({ [field]: mention.id })
        }
        const drop = ({ entry }: CarriedMention) => {
            if (!entry || !kinds.includes(entry.kind) || entry.id === self) toast.info(`Este campo aceita só ${kindNames(kinds)} da campanha.`)
            else pick({ status: null, portraitUrl: null, ...entry })
        }
        const current = value[field]
        return (
            <MentionDrop onDrop={drop}>
                {current ? (
                    <span className="flex items-center gap-1">
                        {badge(current)}
                        <Button type="button" size="icon" variant="ghost" onClick={() => onChange({ [field]: null })} aria-label={`Remover ${JOURNAL_DETAIL_LABELS[field].toLowerCase()}`}>
                            <X aria-hidden />
                        </Button>
                    </span>
                ) : (
                    <MentionField campaignId={campaignId} kinds={kinds} exclude={exclude} label={JOURNAL_DETAIL_LABELS[field]} placeholder={`Busque ${kindNames(kinds)}…`} onPick={pick} />
                )}
            </MentionDrop>
        )
    }

    const steps = () => (
        <div className="space-y-1.5">
            {value.steps.length > 0 && (
                <ol className="space-y-1.5" aria-label="Etapas da missão">
                    {value.steps.map((step, index) => {
                        const change = (next: Partial<typeof step>) => onChange({ steps: value.steps.map((item, i) => (i === index ? { ...item, ...next } : item)) })
                        return (
                            <li key={index} className="flex items-center gap-2">
                                <Checkbox checked={step.done} onCheckedChange={(done) => change({ done })} aria-label={`Etapa ${index + 1} concluída`} />
                                <Input className="h-8 min-w-0 flex-1" value={step.text} maxLength={L.step} aria-label={`Etapa ${index + 1}`} onChange={(event) => change({ text: event.target.value })} />
                                <Button type="button" size="icon" variant="ghost" onClick={() => onChange({ steps: value.steps.filter((_, i) => i !== index) })} aria-label={`Remover etapa ${index + 1}`}>
                                    <X aria-hidden />
                                </Button>
                            </li>
                        )
                    })}
                </ol>
            )}
            {value.steps.length < L.steps && (
                <Button type="button" size="sm" variant="outline" onClick={() => onChange({ steps: [...value.steps, { text: "", done: false }] })}>
                    <Plus aria-hidden /> Adicionar etapa
                </Button>
            )}
        </div>
    )

    const participants = () => {
        const kinds: readonly JournalEntryKind[] = DETAIL_TARGET_KINDS.participants
        const list = value.participants
        const full = list.length >= L.participants
        const add = (type: "entry" | "monster", id: string) => {
            if (full) toast.info(`Um encontro aceita até ${L.participants} participantes diferentes.`)
            else if (list.some((item) => item.kind === type && item.id === id)) toast.info("Este participante já está na lista. Mude a quantidade.")
            else onChange({ participants: [...list, { kind: type, id, count: 1 }] })
        }
        const addEntry = (mention: JournalMentionDto) => {
            onMention(mention)
            add("entry", mention.id)
        }
        const addMonster = (id: string, name: string) => {
            setNames((current) => ({ ...current, [id]: name }))
            add("monster", id)
        }
        const drop = ({ entry, href, label }: CarriedMention) => {
            const catalog = parseMentionHref(href)
            if (entry && kinds.includes(entry.kind) && entry.id !== self) addEntry({ status: null, portraitUrl: null, ...entry })
            else if (catalog?.type === MONSTER) addMonster(catalog.id, label)
            else toast.info(`Os participantes são ${kindNames(kinds)} da campanha ou monstro do catálogo.`)
        }
        return (
            <MentionDrop onDrop={drop} className="space-y-2">
                {list.length > 0 && (
                    <ul className="space-y-1.5" aria-label="Participantes do encontro">
                        {list.map((item, index) => {
                            const name = item.kind === "entry" ? (mentions?.find(item.id)?.title ?? "Registro removido") : names[item.id] || "Saiu do catálogo"
                            return (
                                <li key={`${item.kind}:${item.id}`} className="flex items-center gap-2">
                                    <span className="min-w-0 flex-1">{item.kind === "entry" ? badge(item.id) : names[item.id] ? <CatalogMentionBadge id={item.id} type={MONSTER} label={name} /> : <MentionChip label={name} type={MONSTER} muted />}</span>
                                    <Input
                                        type="number"
                                        min={1}
                                        max={L.count}
                                        className="h-8 w-20"
                                        value={item.count}
                                        aria-label={`Quantidade de ${name}`}
                                        onChange={(event) => onChange({ participants: list.map((other, i) => (i === index ? { ...other, count: Math.min(L.count, Math.max(1, Math.trunc(Number(event.target.value)) || 1)) } : other)) })}
                                    />
                                    <Button type="button" size="icon" variant="ghost" onClick={() => onChange({ participants: list.filter((_, i) => i !== index) })} aria-label={`Remover ${name}`}>
                                        <X aria-hidden />
                                    </Button>
                                </li>
                            )
                        })}
                    </ul>
                )}
                {!full && (
                    <div className="grid gap-2 sm:grid-cols-2">
                        <MentionField campaignId={campaignId} kinds={kinds} exclude={[...exclude, ...list.map((item) => item.id)]} label="Participante da campanha" placeholder="Busque na campanha…" onPick={addEntry} />
                        <CatalogPicker kind="monster" value={null} onChange={(choice) => choice && addMonster(choice.id, choice.name ?? "")} />
                    </div>
                )}
            </MentionDrop>
        )
    }

    const controls: Record<JournalDetailField, () => ReactNode> = {
        location: () => reference("location"),
        holder: () => reference("holder"),
        bond: () => text("bond"),
        motivation: () => text("motivation"),
        roleplay: () => text("roleplay"),
        reward: () => text("reward"),
        scope: () => (
            <GlassSelector<QuestScope>
                size="sm"
                allowDeselect
                layoutId="journal-detail-scope"
                value={value.scope ?? undefined}
                onChange={(scope) => onChange({ scope: (Array.isArray(scope) ? scope[0] : scope) || null })}
                options={QUEST_SCOPES.map((scope) => ({ value: scope, label: QUEST_SCOPE_LABELS[scope] }))}
            />
        ),
        rarity: () => <Input id="journal-detail-rarity" maxLength={L.short} value={value.rarity} onChange={(event) => onChange({ rarity: event.target.value })} />,
        steps,
        map: () => <MapField campaignId={campaignId} value={value.map} name={mapName} onChange={(map) => onChange({ map })} />,
        participants,
    }
    const share = (field: JournalDetailField, shared: boolean) => onChange({ shared: shared ? [...value.shared, field] : value.shared.filter((item) => item !== field) })
    return (
        <fieldset className="grid min-w-0 gap-3 rounded-xl border border-white/10 p-3 md:col-span-2 md:grid-cols-2" data-testid="journal-details-fields">
            <legend className="px-1 text-sm font-medium">Detalhes</legend>
            <p className="text-[11px] text-white/50 md:col-span-2">Aparecem ao passar por uma menção. Os jogadores só recebem os campos marcados, depois de publicar.</p>
            {fields.map((field) => (
                <div key={field} className={cn("min-w-0 space-y-1", (field === "steps" || field === "participants") && "md:col-span-2")}>
                    <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`journal-detail-${field}`}>{JOURNAL_DETAIL_LABELS[field]}</Label>
                        {canShareDetail(field) ? (
                            <label className="flex items-center gap-1.5 text-[11px] text-white/60">
                                <Checkbox checked={value.shared.includes(field)} onCheckedChange={(shared) => share(field, shared)} aria-label={`Mostrar “${JOURNAL_DETAIL_LABELS[field]}” aos jogadores`} />
                                Jogadores veem
                            </label>
                        ) : (
                            <span className="text-[11px] text-white/50">Só você vê</span>
                        )}
                    </div>
                    {controls[field]()}
                </div>
            ))}
        </fieldset>
    )
}
