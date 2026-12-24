"use client"

import type { ReactNode } from "react"
import { isLink, linkRefs, linkShape, splitRow, type Fields } from "../../../../reconcile/patch"
import type { ReconcileDto } from "../../../../reconcile/dto"
import { catalogKey } from "../../../../session-prep/view"
import { isShort } from "../../../../reconcile/view"
import { JournalBody } from "../../../journal/JournalBody"
import { CompareFields } from "../../structure/proposal-fields"
import { useReconcile } from "./reconcile-context"

/** Uma ligação pelo nome de quem ou do que ela aponta. */
export function linkText(cited: ReconcileDto["cited"], field: string, value: string): string {
    const shape = linkShape(field)
    if (shape === "scene") return value ? (cited.scenes.find((scene) => `node:${scene.id}` === value)?.title ?? "Cena removida") : "Em qualquer cena"
    const names = linkRefs({ [field]: value }).map((ref) => (ref.type === "entry" ? cited.entries.find((entry) => entry.id === ref.id)?.title : cited.catalog[catalogKey(ref)]) ?? "Registro removido")
    const linked = names.join(", ")
    const name = shape === "row" ? splitRow(value).name : ""
    if (!linked) return name || "Sem ligação"
    return name && name !== linked ? `${name} (${linked})` : linked
}
/** Um campo como o mestre o lê: menções com nome e os blocos do diário. */
export function FieldText({ field, value }: { field: string; value: string | undefined }) {
    const { dto } = useReconcile()
    if (isLink(field)) return <p className="break-words font-medium text-white">{linkText(dto.cited, field, value ?? "")}</p>
    if (!value) return null
    if (isShort(field)) return <p className="break-words font-medium text-white">{value}</p>
    return (
        <JournalBody campaignId={dto.campaignId} mentions={dto.cited.entries} images={dto.cited.images} catalogImages={dto.cited.catalogImages}>
            {value}
        </JournalBody>
    )
}

/** Só os campos que mudam, lado a lado. */
export function FieldsDiff({ keys, labels, sides, names }: { keys: readonly string[]; labels: Record<string, string>; sides: readonly Fields[]; names: readonly string[] }) {
    const seen = new Map<string, number>()
    const rows = keys.map((key) => {
        const name = labels[key] ?? "Texto"
        const again = (seen.get(name) ?? 0) + 1
        seen.set(name, again)
        // Duas condições de um marco têm o mesmo nome.
        return { label: again > 1 ? `${name} ${again}` : name, sides: sides.map((fields): ReactNode => fields[key] || (isLink(key) && fields[key] !== undefined) ? <FieldText key={key} field={key} value={fields[key]} /> : null) }
    })
    return <CompareFields rows={rows} labels={names} />
}
