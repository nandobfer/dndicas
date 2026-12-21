"use client"

import type { ReactNode } from "react"
import { FieldTrigger } from "@/components/ui/opex/field-trigger"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import type { AiModelDto } from "@/lib/ai/providers"

interface AiModelPickerProps<T extends AiModelDto> {
    id: string
    models: readonly T[]
    /** Modelo escolhido (da lista) ou o id salvo quando ele não está na lista. */
    selected: T | undefined
    savedId?: string | null
    onPick: (model: T) => void
    getKey?: (model: T) => string
    /** Selo à direita da opção (ex.: modo da transcrição). */
    badge?: (model: T) => ReactNode
    loading?: boolean
    disabled?: boolean
    invalid?: boolean
    loadError?: boolean
    placeholder: string
    "aria-label"?: string
}

/** Seletor de modelo das features de IA: busca tolerante por nome, id e grupo, na largura do campo. */
export function AiModelPicker<T extends AiModelDto>({ id, models, selected, savedId, onPick, getKey = (m) => m.id, badge, loading, disabled, invalid, loadError, placeholder, ...rest }: AiModelPickerProps<T>) {
    return (
        <SearchPicker<T>
            trigger={<FieldTrigger id={id} aria-label={rest["aria-label"]} placeholder={placeholder} invalid={invalid} value={selected ? selected.name : savedId || undefined} disabled={disabled} />}
            items={models}
            getKey={getKey}
            searchKeys={["name", "id", "group"]}
            renderItem={(item) => <AiModelOption model={item} badge={badge?.(item)} />}
            onPick={onPick}
            loading={loading}
            disabled={disabled}
            matchTriggerWidth
            placeholder="Buscar modelo"
            searchLabel="Buscar modelo"
            listLabel="Modelos"
            emptyText={loadError ? "Não foi possível listar os modelos" : "Nenhum modelo disponível"}
            emptySearchText="Nenhum modelo encontrado"
        />
    )
}

function AiModelOption({ model, badge }: { model: AiModelDto; badge?: ReactNode }) {
    return (
        <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{model.name}</span>
                <span className="block truncate font-mono text-[11px] text-muted-foreground">{model.id}</span>
            </span>
            {badge}
            {model.free && <span className="shrink-0 rounded bg-primary/15 px-1.5 text-[10px] font-medium text-primary">grátis</span>}
        </span>
    )
}
