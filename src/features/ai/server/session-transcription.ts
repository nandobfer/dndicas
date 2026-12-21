import { DomainError } from "@/lib/api/route"
import { getAiProviderStatuses } from "@/lib/ai/catalog"
import { getAiProvider } from "@/lib/ai/providers"
import { sessionTranscriptionSettings, defaults, type SessionTranscriptionSettings, type TranscriptionSettings } from "../session-transcription"
import type { AiFeatureAvailability } from "../types"
import { loadFeature, assertCatalog, persistFeature, normalizeProvider, availability } from "./settings"

export const SESSION_TRANSCRIPTION_FEATURE = "session-transcription"
const LABEL = '"Transcrição de sessões"'

export const loadSessionTranscription = () => loadFeature(SESSION_TRANSCRIPTION_FEATURE, sessionTranscriptionSettings, defaults)

/** Pode transcrever agora? Sem `available`, `reason` explica (pt-BR, só para quem administra). */
export async function transcriptionAvailability(settings: TranscriptionSettings): Promise<AiFeatureAvailability> {
    if (!settings.enabled) return { available: false, reason: "Transcrição de sessões está desligada em Integrações › Agentes" }
    return availability(settings, LABEL)
}

export async function attributionAvailability(settings: SessionTranscriptionSettings["attribution"]): Promise<AiFeatureAvailability> {
    if (!settings.enabled) return { available: false, reason: "Sugestão de personagem desligada. Ligue a chave para usá-la." }
    return availability(settings, '"Sugestão de personagem"')
}

/** Configuração com a disponibilidade das duas etapas, para a aba Integrações → Agentes → Transcrição de sessões. */
export async function sessionTranscriptionDto() {
    const loaded = await loadSessionTranscription()
    return {
        ...loaded,
        availability: {
            transcription: await transcriptionAvailability(loaded.settings.transcription),
            attribution: await attributionAvailability(loaded.settings.attribution),
        },
    }
}

/** Confere a conexão do provedor de cada escolha e, no modo `arquivo`, o modelo no catálogo do provedor. */
async function assertTranscription(settings: TranscriptionSettings) {
    const statuses = await getAiProviderStatuses()
    for (const choice of [settings, ...settings.fallbacks]) {
        if (!choice.provider || !choice.model) continue
        if (choice.modo === "arquivo") {
            await assertCatalog({ enabled: settings.enabled, provider: choice.provider, model: choice.model, agent: null, variant: null, temperature: null, maxOutputTokens: null })
            continue
        }
        const status = statuses.find((item) => item.id === choice.provider)
        if (settings.enabled && !status?.connected)
            throw new DomainError(409, `${getAiProvider(choice.provider).name} não está conectado: teste a conexão antes de ativar a feature`, "AI_PROVIDER_DISCONNECTED")
    }
}

export async function saveSessionTranscription(input: SessionTranscriptionSettings, actor: string) {
    const attribution = normalizeProvider(input.attribution)
    await assertTranscription(input.transcription)
    await assertCatalog(attribution)
    await persistFeature(SESSION_TRANSCRIPTION_FEATURE, { ...input, attribution }, actor, await loadSessionTranscription())
    return sessionTranscriptionDto()
}
