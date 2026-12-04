import { getAiProvider, isAiProviderId, isCustomAiProviderId, type AiProviderId, type AiProviderStatusDto } from "@/lib/ai/providers"

/**
 * Seletores de provedor de texto (DND-81, módulo PURO): a única fonte das opções de provedor das features e agentes de
 * texto. Parte da lista da biblioteca (`useAiProviderStatuses`: fixos na ordem do catálogo e depois os customizados
 * OpenAI compatible) e mantém só quem gera texto — o JEV fica de fora mesmo quando a lista vem com `includeAll`.
 */

/** Provedores que um agente não aceita, com o motivo exibido na opção (desabilitada) e na recusa do servidor. */
export type ProviderRestrictions = Partial<Record<AiProviderId, string>>

export interface ProviderOption {
    value: AiProviderId
    label: string
    disabled: boolean
    /** Motivo de a opção estar desabilitada (restrição do agente ou provedor não conectado). */
    title: string | undefined
}

export function isTextProviderStatus(item: AiProviderStatusDto): boolean {
    return isAiProviderId(item.id) && getAiProvider(item.id).supportsTextGeneration
}

/** Opções do seletor: todos os provedores de texto, desabilitando os restritos e os não conectados (com o motivo). */
export function textProviderOptions(providers: readonly AiProviderStatusDto[], restrictions: ProviderRestrictions = {}): ProviderOption[] {
    return providers.filter(isTextProviderStatus).map((item) => {
        const restriction = restrictions[item.id]
        if (restriction) return { value: item.id, label: item.name, disabled: true, title: `${item.name}: ${restriction}` }
        return { value: item.id, label: item.name, disabled: !item.connected, title: item.connected ? item.name : `${item.name}: não conectado` }
    })
}

/**
 * O valor salvo é um provedor customizado que já foi excluído? Mesma regra do `AiProviderTabs` da biblioteca (OPE-230,
 * D4): sem a lista carregada não dá para dizer que foi excluído.
 */
export function isRemovedTextProvider(providers: readonly AiProviderStatusDto[], value: string | null | undefined): value is AiProviderId {
    return Boolean(value && isCustomAiProviderId(value) && providers.length > 0 && !providers.some((item) => item.id === value))
}

/** Há algum provedor de texto conectado e permitido? */
export function anyTextProviderConnected(providers: readonly AiProviderStatusDto[], restrictions: ProviderRestrictions = {}): boolean {
    return textProviderOptions(providers, restrictions).some((option) => !option.disabled)
}
