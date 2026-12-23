import { aiAgentsTester, type AiAgentCheck } from "@nandobfer/integracoes/ia/agents/server"
import type { TesterContext } from "@nandobfer/integracoes/server"

/**
 * Teste do hub "Agentes" (`/integracoes/ia`, DND-79): a disponibilidade de cada agente do dndicas que usa IA (provedor e
 * modelo escolhidos, provedor configurado e conectado), mais o Redator de termos do módulo Termos.
 */
async function agentChecks(): Promise<readonly AiAgentCheck[]> {
    const [settings, maddox, opex, termos, sessions, analyses, readers, structurers] = await Promise.all([
        import("./settings"),
        import("@/features/maddox/server/settings"),
        import("@/features/opex-agent/server/settings"),
        import("@nandobfer/integracoes/termos/server"),
        import("./session-transcription"),
        import("./session-analysis"),
        import("./material-reader"),
        import("./campaign-structurer"),
    ])
    const [image, understanding, entityImport, maddoxSettings, opexSettings, transcription, analysis, materials, structure] = await Promise.all([
        settings.loadImageGeneratorSettings(),
        settings.loadEntityUnderstandingSettings(),
        settings.loadEntityImportSettings(),
        maddox.loadMaddoxSettings(),
        opex.loadOpexSettings(),
        sessions.loadSessionTranscription(),
        analyses.loadSessionAnalysis(),
        readers.loadMaterialReader(),
        structurers.loadCampaignStructurer(),
    ])
    const own: AiAgentCheck[] = [
        { label: "Gerador de imagens", enabled: image.settings.enabled, availability: await settings.availabilityOfImageGenerator(image.settings) },
        { label: "Entender com IA", enabled: understanding.settings.enabled, availability: await settings.availabilityOfEntityUnderstanding(understanding.settings) },
        { label: "Importador 5etools", enabled: entityImport.settings.enabled, availability: await settings.availabilityOfEntityImport(entityImport.settings) },
        { label: "Agente Opex", enabled: opexSettings.settings.enabled, availability: await opex.opexAvailability(opexSettings.settings) },
        { label: "Agente Maddox", enabled: maddoxSettings.settings.enabled, availability: await maddox.maddoxAvailability(maddoxSettings.settings) },
        {
            label: "Transcrição de sessões",
            enabled: transcription.settings.transcription.enabled,
            availability: await sessions.transcriptionAvailability(transcription.settings.transcription),
        },
        { label: "Análise de sessões", enabled: analysis.settings.analysis.enabled, availability: await analyses.analysisAvailability(analysis.settings) },
        { label: "Leitor de materiais", enabled: materials.settings.reader.enabled, availability: await readers.readerAvailability(materials.settings) },
        { label: "Estruturador de campanhas", enabled: structure.settings.structurer.enabled, availability: await structurers.structurerAvailability(structure.settings) },
    ]
    return [...own, ...(await termos.termosAiAgentChecks()())]
}

const tester = aiAgentsTester(agentChecks)

export function testAgentsHub(context: TesterContext) {
    return tester(context)
}
