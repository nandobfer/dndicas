"use client"

import type { ReactNode } from "react"
import type { Fields } from "../../../../reconcile/patch"
import { isShort } from "../../../../reconcile/view"
import { JournalBody } from "../../../journal/JournalBody"
import { CompareFields } from "../../structure/proposal-fields"
import { useReconcile } from "./reconcile-context"

/** Um campo como o mestre o lê: menções com nome e os blocos do diário. */
export function FieldText({ field, value }: { field: string; value: string | undefined }) {
    const { dto } = useReconcile()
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
        return { label: again > 1 ? `${name} ${again}` : name, sides: sides.map((fields): ReactNode => fields[key] ? <FieldText key={key} field={key} value={fields[key]} /> : null) }
    })
    return <CompareFields rows={rows} labels={names} />
}
