"use client"

import { useState } from "react"
import { Library, Loader2, X } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { useDebounce } from "@/core/hooks/useDebounce"
import { useItems } from "@/features/items/api/items-queries"
import { useMonsters } from "@/features/monsters/api/monsters-queries"
import type { JournalCatalogKind } from "../../journal/constants"
import type { JournalEntryDraftDto } from "../../journal/types"

export type CatalogChoice = NonNullable<JournalEntryDraftDto["catalog"]>

const TEXTS: Record<JournalCatalogKind, { search: string; empty: string }> = {
    monster: { search: "Busque no catálogo de monstros…", empty: "Nenhum monstro encontrado." },
    item: { search: "Busque no catálogo de itens…", empty: "Nenhum item encontrado." },
}
const DEBOUNCE_MS = 300
const RESULTS = 8

/** De onde a entidade veio no catálogo (DND-124). É só uma referência do mestre: não cria ficha nem é publicada. */
export function CatalogPicker({ kind, value, onChange }: { kind: JournalCatalogKind; value: CatalogChoice | null; onChange: (value: CatalogChoice | null) => void }) {
    const [text, setText] = useState("")
    const term = useDebounce(text.trim(), DEBOUNCE_MS)
    const ready = !value && term.length >= 2
    const filters = { search: term, status: "active" } as const
    const monsters = useMonsters(filters, 1, RESULTS, { enabled: ready && kind === "monster" })
    const items = useItems(filters, 1, RESULTS, { enabled: ready && kind === "item" })
    const query = kind === "monster" ? monsters : items
    const rows: { _id: string; name: string }[] = query.data?.items ?? []
    if (value) {
        return (
            <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 px-2 py-0.5 text-xs text-white/80" data-testid="journal-catalog-picked">
                <Library className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{value.name ?? "Origem removida do catálogo"}</span>
                <button type="button" className="rounded-full p-0.5 hover:bg-white/10" onClick={() => onChange(null)} aria-label="Remover a origem no catálogo">
                    <X className="h-3 w-3" aria-hidden />
                </button>
            </span>
        )
    }
    return (
        <div className="space-y-1">
            <div className="relative">
                <Input value={text} onChange={(event) => setText(event.target.value)} placeholder={TEXTS[kind].search} maxLength={100} aria-label={TEXTS[kind].search} />
                {ready && query.isFetching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-white/50" aria-hidden />}
            </div>
            {ready && query.isError && (
                <p className="text-xs text-destructive" role="alert">
                    Não foi possível consultar o catálogo.
                </p>
            )}
            {ready && query.data && (
                <ul className="max-h-40 overflow-auto rounded-lg border border-white/10" role="listbox" aria-label="Resultados do catálogo">
                    {rows.length === 0 && <li className="px-3 py-2 text-xs text-white/50">{TEXTS[kind].empty}</li>}
                    {rows.map((row) => (
                        <li key={row._id}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={false}
                                className="w-full px-3 py-1.5 text-left text-sm hover:bg-white/[0.06]"
                                onClick={() => {
                                    onChange({ kind, id: row._id, name: row.name })
                                    setText("")
                                }}
                            >
                                {row.name}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
