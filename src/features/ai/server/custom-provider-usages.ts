import { dbConnect } from "@/lib/db"
import { LEGAL_AI_AGENT } from "@nandobfer/integracoes/termos"
import { AiFeatureSetting } from "@/lib/db/models/Ai"

/** Nome e aba de cada configuração de agente do dndicas (`ai_feature_settings.feature`) no hub "Agentes". */
const AGENT_PAGES: Readonly<Record<string, { label: string; tab: string }>> = {
    "image-generator": { label: "Gerador de imagens", tab: "gerador-imagens" },
    "entity-understanding": { label: "Entender com IA", tab: "entender-com-ia" },
    "entity-import": { label: "Importador 5etools", tab: "importador-5etools" },
    "opex-agent": { label: "Agente Opex", tab: "agente-opex" },
    maddox: { label: "Agente Maddox", tab: "agente-maddox" },
    [LEGAL_AI_AGENT.key]: { label: "Redator de termos", tab: "redator-de-termos" },
}

/** O valor (em qualquer profundidade) cita o provedor? */
function mentions(value: unknown, providerId: string): boolean {
    if (value === providerId) return true
    if (Array.isArray(value)) return value.some((item) => mentions(item, providerId))
    if (value && typeof value === "object") return Object.values(value).some((item) => mentions(item, providerId))
    return false
}

/**
 * Onde um provedor customizado (`custom-<slug>`) é usado pelos agentes do app (principal, reservas ou modelos por
 * rigor): a confirmação da exclusão lista esses usos (DND-79, `configureIaServer({ customProviderUsages })`).
 */
export async function customProviderUsages(providerId: string): Promise<{ label: string; href: string }[]> {
    await dbConnect()
    const docs = await AiFeatureSetting.find({}).select({ feature: 1, settings: 1 }).lean()
    return docs.flatMap((doc) => {
        if (!mentions(doc.settings, providerId)) return []
        const page = AGENT_PAGES[doc.feature]
        return [{ label: page?.label ?? doc.feature, href: `/integracoes/ia${page ? `?aba=${page.tab}` : ""}` }]
    })
}
