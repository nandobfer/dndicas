"use client"

import { Label } from "@/components/ui/opex/label"
import { Input } from "@/components/ui/opex/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { PREP_LIMITS } from "../../../../session-prep/constants"
import { entryLink, linkRefs, linkShape, rowLink, splitRow } from "../../../../reconcile/patch"
import { EntryPicker, type PickedEntry } from "../../../journal/EntryPicker"
import { linkText } from "./FieldText"
import { useReconcile } from "./reconcile-context"

const ANYWHERE = "any"

/** Quem ou o que um campo liga, escolhido por nome. `names`: quem o mestre acabou de escolher e a tela ainda não conhece. */
export function LinkField({ id, field, label, value, placeId, names, onChange }: { id: string; field: string; label: string; value: string; placeId: string; names: Readonly<Record<string, PickedEntry>>; onChange: (value: string, picked?: PickedEntry) => void }) {
    const { dto } = useReconcile()
    const { campaignId, cited } = dto
    const shape = linkShape(field)
    if (shape === "scene") {
        const scenes = cited.scenes.filter((scene) => scene.placeId === placeId)
        return (
            <div className="space-y-1.5">
                <Label htmlFor={id}>{label}</Label>
                <Select value={value || ANYWHERE} onValueChange={(next) => onChange(next === ANYWHERE ? "" : next)}>
                    <SelectTrigger id={id} aria-label={label}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={ANYWHERE}>Em qualquer cena</SelectItem>
                        {value && !scenes.some((scene) => `node:${scene.id}` === value) && <SelectItem value={value}>{linkText(cited, field, value)}</SelectItem>}
                        {scenes.map((scene) => (
                            <SelectItem key={scene.id} value={`node:${scene.id}`}>
                                {scene.title}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
        )
    }
    const row = shape === "row" ? splitRow(value) : null
    const refs = linkRefs({ [field]: value })
    const shown = refs.map((ref): PickedEntry => {
        const entry = ref.type === "entry" ? (names[ref.id] ?? cited.entries.find((item) => item.id === ref.id)) : undefined
        if (entry) return { id: ref.id, kind: entry.kind, title: entry.title }
        return { id: ref.id, kind: ref.type === "catalog" && ref.kind === "monster" ? "npc" : "item", title: linkText(cited, "link:about", ref.type === "entry" ? entryLink(ref.id) : `catalog:${ref.kind}:${ref.id}`) }
    })
    const all = value.split(",").filter(Boolean)
    const picker = (current: PickedEntry | null, change: (entry: PickedEntry | null) => void, key?: string) => <EntryPicker key={key} campaignId={campaignId} value={current} exclude={refs.map((ref) => ref.id)} placeholder="Buscar na campanha…" onChange={change} />
    return (
        <div role="group" aria-labelledby={`${id}-nome`} data-testid="adjust-link" className="space-y-1.5">
            <span id={`${id}-nome`} className="text-sm font-medium">
                {label}
            </span>
            {row && <Input aria-label={`Nome: ${label}`} value={row.name} maxLength={PREP_LIMITS.title} onChange={(event) => onChange(rowLink(row.link, event.target.value))} />}
            {shape === "records" ? (
                <>
                    <div className="flex flex-wrap gap-1">{shown.map((entry, i) => picker(entry, () => onChange(all.filter((_, at) => at !== i).join(",")), entry.id))}</div>
                    {picker(null, (entry) => entry && onChange([...all, entryLink(entry.id)].join(","), entry), "novo")}
                </>
            ) : (
                picker(shown[0] ?? null, (entry) => {
                    const link = entryLink(entry?.id ?? null)
                    // Quem entra no lugar traz o próprio nome.
                    onChange(row ? rowLink(link, entry ? entry.title.slice(0, PREP_LIMITS.title) : row.name) : link, entry ?? undefined)
                })
            )}
        </div>
    )
}
