"use client"

import { REMOVED_AI_PROVIDER_LABEL } from "@nandobfer/integracoes/ia/react"
import { OptionTabs, type OptionTabsOption } from "@/components/ui/opex/option-tabs"
import type { AiProviderStatusDto } from "@/lib/ai/providers"
import { anyTextProviderConnected, isRemovedTextProvider, textProviderOptions, type ProviderRestrictions } from "../../provider-options"

interface TextProviderTabsProps {
    id: string
    providers: readonly AiProviderStatusDto[]
    value: string | null
    onChange: (next: string) => void
    /** Provedores que o agente não aceita, com o motivo (ficam na lista, desabilitados). */
    restrictions?: ProviderRestrictions
    /** Opções antes dos provedores (ex.: "Mesmo do agente"), sempre habilitadas. */
    leadingOptions?: readonly OptionTabsOption<string>[]
    /** Aviso exibido acima da lista quando nenhum provedor selecionável está conectado. */
    emptyText?: string
}

/**
 * Seletor de provedor de texto dos agentes (DND-81): a lista completa de `textProviderOptions`, sempre visível. Sem
 * provedor selecionável conectado, o aviso aparece junto da lista (os restritos continuam visíveis com o motivo). Um
 * provedor customizado salvo e já excluído aparece como "Provedor removido" (desabilitado e marcado), com o aviso para
 * trocar só esta seleção (o efeito na disponibilidade do agente fica no aviso de disponibilidade da aba, pelo estado real) — mesmo tratamento do `AiProviderTabs` da biblioteca, que não aceita o motivo das restrições por agente.
 */
export function TextProviderTabs({ id, providers, value, onChange, restrictions = {}, leadingOptions = [], emptyText }: TextProviderTabsProps) {
    const removed = isRemovedTextProvider(providers, value)
    const options: OptionTabsOption<string>[] = [
        ...leadingOptions,
        ...textProviderOptions(providers, restrictions),
        ...(removed && value ? [{ value, label: REMOVED_AI_PROVIDER_LABEL, disabled: true, title: "O provedor customizado foi excluído: escolha outro provedor" }] : []),
    ]
    const showEmpty = Boolean(emptyText) && leadingOptions.length === 0 && !anyTextProviderConnected(providers, restrictions)
    return (
        <>
            {showEmpty && <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{emptyText}</p>}
            <OptionTabs<string> id={id} options={options} value={value ?? ""} onChange={onChange} className="w-full flex-wrap" />
            {removed && (
                <p role="alert" className="text-sm text-destructive" data-slot="removed-provider">
                    O provedor salvo nesta seleção foi excluído: escolha outro provedor.
                </p>
            )}
        </>
    )
}
