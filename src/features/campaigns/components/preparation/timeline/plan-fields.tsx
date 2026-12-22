"use client"

import { useId, useState } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Textarea } from "@/components/ui/opex/textarea"
import { GlassSelector } from "@/components/ui/glass-selector"
import { randomId } from "@/lib/random-id"
import type { JournalMentionDto } from "../../../journal/types"
import { PLAN_LIMITS } from "../../../plan/constants"
import type { PlanChoice, PlanClause, PlanMilestone, PlanRequirement } from "../../../plan/schema"
import { EntryPicker } from "../../journal/EntryPicker"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { useTimeline, useTimelineActions } from "./timeline-context"
import { PLAN_ICONS, PlanItemSelect } from "./timeline-ui"

const chip = "inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-xs text-white/85"
const remove = "grid size-5 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-8"

export interface EntryFieldProps {
    ids: readonly string[]
    /** Registros que o plano salvo já cita e os escolhidos agora. */
    known: ReadonlyMap<string, JournalMentionDto>
    onChange: (ids: string[], picked?: JournalMentionDto) => void
    label: string
    placeholder?: string
}

/** Registros do diário ligados ao item: NPCs, lugares, facções, pistas, acontecimentos… */
export function EntryField({ ids, known, onChange, label, placeholder = "Buscar NPC, lugar, facção, pista…" }: EntryFieldProps) {
    const { campaign, editable } = useTimelineActions()
    const [adding, setAdding] = useState(false)
    return (
        <div className="space-y-2">
            {ids.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label={label}>
                    {ids.map((id) => {
                        const entry = known.get(id)
                        const title = entry?.title ?? "Registro removido"
                        return (
                            <li key={id} className="inline-flex max-w-full items-center gap-0.5">
                                {entry ? <JournalMentionBadge campaignId={campaign.id} id={id} kind={entry.kind} label={title} /> : <span className={chip}>{title}</span>}
                                {editable && (
                                    <button type="button" className={remove} aria-label={`Desligar ${title}`} onClick={() => onChange(ids.filter((item) => item !== id))}>
                                        <X className="size-3" aria-hidden />
                                    </button>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
            {editable &&
                ids.length < PLAN_LIMITS.involved &&
                (adding ? (
                    <div className="flex items-start gap-1">
                        <div className="min-w-0 flex-1">
                            <EntryPicker campaignId={campaign.id} value={null} exclude={[...ids]} placeholder={placeholder} onChange={(entry) => entry && onChange([...ids, entry.id], { ...entry, status: null, portraitUrl: null })} />
                        </div>
                        <Button type="button" size="icon" variant="ghost" aria-label="Fechar a busca" onClick={() => setAdding(false)}>
                            <X aria-hidden />
                        </Button>
                    </div>
                ) : (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(true)}>
                        <Plus aria-hidden /> Ligar registro
                    </Button>
                ))}
            {!editable && !ids.length && <p className="text-xs text-white/50">Nenhum registro ligado.</p>}
        </div>
    )
}

const MODES = [
    { value: "all" as const, label: "Todos" },
    { value: "any" as const, label: "Qualquer um" },
]

export function RequirementsField({ id, value, onChange }: { id: string; value: readonly PlanRequirement[]; onChange: (value: PlanRequirement[]) => void }) {
    const { tree } = useTimeline()
    const { editable, open } = useTimelineActions()
    const scope = useId()
    const set = (index: number, group: PlanRequirement | null) => onChange(value.flatMap((item, i) => (i === index ? (group ? [group] : []) : [item])))
    const inside = new Set(tree.subtreeOf(id).map((node) => node.id))
    const above = new Set(tree.ancestorsOf(id).map((node) => node.id))
    const selectable = (used: readonly string[]) => (node: { id: string }) => !inside.has(node.id) && !above.has(node.id) && !used.includes(node.id)
    return (
        <div className="space-y-2">
            {value.map((group, index) => (
                <div key={index} role="group" aria-label={`Exigência ${index + 1}`} className="space-y-2 rounded-lg border border-white/10 p-2">
                    {group.nodeIds.length > 1 && <GlassSelector size="sm" value={group.mode} options={MODES} disabled={!editable} layoutId={`${scope}-${index}`} onChange={(mode) => set(index, { ...group, mode: mode as PlanRequirement["mode"] })} />}
                    <ul className="flex flex-wrap gap-1.5">
                        {group.nodeIds.map((nodeId) => {
                            const node = tree.byId.get(nodeId)
                            const Icon = node && PLAN_ICONS[node.kind]
                            const rest = group.nodeIds.filter((item) => item !== nodeId)
                            return (
                                <li key={nodeId} className={chip}>
                                    {Icon && <Icon className="size-3 shrink-0 text-primary" aria-hidden />}
                                    <button type="button" className="min-w-0 truncate hover:underline" onClick={() => open(nodeId)} disabled={!node}>
                                        {node?.title ?? "Item removido"}
                                    </button>
                                    {editable && (
                                        <button type="button" className={remove} aria-label={`Tirar a exigência de ${node?.title ?? "item removido"}`} onClick={() => set(index, rest.length ? { ...group, nodeIds: rest } : null)}>
                                            <X className="size-3" aria-hidden />
                                        </button>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                    {editable && group.nodeIds.length < PLAN_LIMITS.requires && <PlanItemSelect value={null} accepts={selectable(group.nodeIds)} label={`Mais um item na exigência ${index + 1}`} placeholder="Mais um item…" onChange={(nodeId) => set(index, { ...group, nodeIds: [...group.nodeIds, nodeId] })} />}
                </div>
            ))}
            {editable && value.length < PLAN_LIMITS.groups && <PlanItemSelect value={null} accepts={selectable([])} label="Nova exigência" placeholder={value.length ? "E também exige…" : "Só acontece depois de…"} onChange={(nodeId) => onChange([...value, { mode: "all", nodeIds: [nodeId] }])} />}
            {!editable && !value.length && <p className="text-xs text-white/50">Não depende de nenhum item.</p>}
        </div>
    )
}

type Known = Pick<EntryFieldProps, "known">
type Picked = (entry: JournalMentionDto) => void

const PARTS = [
    { key: "conditions", title: "Condições", one: "Condição", hint: "O que precisa estar valendo para o marco acontecer." },
    { key: "choices", title: "Alternativas", one: "Alternativa", hint: "Caminhos que o grupo pode tomar. Com um destino, viram rotas no mapa." },
    { key: "consequences", title: "Consequências", one: "Consequência", hint: "O que muda no mundo depois dele." },
] as const

export function MilestoneField({ id, value, onChange, known, onPicked }: { id: string; value: PlanMilestone; onChange: (value: PlanMilestone) => void; onPicked: Picked } & Known) {
    const { editable } = useTimelineActions()
    return (
        <>
            {PARTS.map(({ key, title, one, hint }) => {
                const items: readonly (PlanClause | PlanChoice)[] = value[key]
                const set = (next: readonly (PlanClause | PlanChoice)[]) => onChange({ ...value, [key]: next } as PlanMilestone)
                return (
                    <section key={key} aria-label={title} className="space-y-2 border-t border-white/10 pt-3">
                        <h4 className="text-xs font-semibold text-white/80">{title}</h4>
                        <p className="text-xs text-white/50">{hint}</p>
                        <ol className="space-y-2">
                            {items.map((item, index) => (
                                <li key={item.id} className="space-y-2 rounded-lg border border-white/10 p-2">
                                    <div className="flex items-start gap-1">
                                        <Textarea aria-label={`${one} ${index + 1}`} value={item.text} rows={2} maxLength={PLAN_LIMITS.text} readOnly={!editable} onChange={(event) => set(items.map((other) => (other === item ? { ...item, text: event.target.value } : other)))} />
                                        {editable && (
                                            <Button type="button" size="icon" variant="ghost" aria-label={`Remover ${one.toLowerCase()} ${index + 1}`} onClick={() => set(items.filter((other) => other !== item))}>
                                                <X aria-hidden />
                                            </Button>
                                        )}
                                    </div>
                                    {"targetId" in item && (
                                        <div className="flex items-center gap-1">
                                            <div className="min-w-0 flex-1">
                                                <PlanItemSelect value={item.targetId} accepts={(node) => node.id !== id} disabled={!editable} label={`Destino da alternativa ${index + 1}`} placeholder="Leva a… (opcional)" onChange={(targetId) => set(items.map((other) => (other === item ? { ...item, targetId } : other)))} />
                                            </div>
                                            {editable && item.targetId && (
                                                <Button type="button" size="icon" variant="ghost" aria-label={`Tirar o destino da alternativa ${index + 1}`} onClick={() => set(items.map((other) => (other === item ? { ...item, targetId: null } : other)))}>
                                                    <X aria-hidden />
                                                </Button>
                                            )}
                                        </div>
                                    )}
                                    <EntryField
                                        ids={item.entryIds}
                                        known={known}
                                        label={`Registros da ${one.toLowerCase()} ${index + 1}`}
                                        onChange={(entryIds, picked) => {
                                            set(items.map((other) => (other === item ? { ...item, entryIds } : other)))
                                            if (picked) onPicked(picked)
                                        }}
                                    />
                                </li>
                            ))}
                        </ol>
                        {editable && items.length < PLAN_LIMITS.clauses && (
                            <Button type="button" size="sm" variant="outline" onClick={() => set([...items, { id: randomId(), text: "", entryIds: [], ...(key === "choices" ? { targetId: null } : {}) }])}>
                                <Plus aria-hidden /> {one}
                            </Button>
                        )}
                        {!editable && !items.length && <p className="text-xs text-white/50">Nada registrado.</p>}
                    </section>
                )
            })}
        </>
    )
}
