import { LEGAL_AI_AGENT } from "@nandobfer/integracoes/termos"

/** Rótulos das origens do consumo de IA (agentes do DnDicas), no painel de consumo de cada provedor. */
export const AI_CONSUMPTION_ORIGIN_LABELS: Record<string, string> = {
    'campaign-battlemap-plan':'Battlemaps — Planta',
    'campaign-battlemap-image':'Battlemaps — Arte',
    'campaign-battlemap-detection':'Battlemaps — Detecção',
    'campaign-battlemap-review':'Battlemaps — Conferência',
    "image-generator": "Gerador de imagens",
    'campaign-image':'Campanhas — Geração de imagens',
    "campaign-recording-transcription": "Transcrição de sessões",
    "campaign-recording-attribution": "Transcrição de sessões — Sugestão de personagem",
    "campaign-session-analysis": "Análise de sessões",
    "campaign-session-image": "Análise de sessões — Ilustrações",
    "campaign-material-reading": "Leitor de materiais",
    "campaign-material-transcription": "Leitor de materiais — Áudio",
    "campaign-material-review": "Leitor de materiais — Categoria e conflitos",
    "campaign-structure": "Estruturador de campanhas",
    "campaign-entity-linking": "Estruturador de campanhas — Identificar e vincular",
    "campaign-chapters": "Estruturador de campanhas — Preparação de capítulos",
    "campaign-sessions": "Estruturador de campanhas — Preparação de sessões",
    "campaign-cast": "Estruturador de campanhas — Elenco da sessão",
    "campaign-divergences": "Estruturador de campanhas — Divergências do plano",
    "campaign-atlas": "Estruturador de campanhas — Montagem do atlas",
    "campaign-scene-prep": "Battlemaps — Conferência do lugar da cena",
    "campaign-scene-description": "Battlemaps — Descrição do lugar",
    "entity-understanding": "Entender com IA",
    "entity-import": "Importador 5etools",
    "memory-curator": "Curador de memórias (migração para o Engramind)",
    "opex-agent": "Agente Opex",
    "opex-anonymous-agent": "Agente Opex (visitantes)",
    "opex-title": "Agente Opex (títulos)",
    "maddox-interview": "Agente Maddox (entrevistas)",
    "maddox-narration": "Agente Maddox (narração)",
    "maddox-validation": "Agente Maddox (validação de ações)",
    "maddox-combat-prep": "Agente Maddox (preparação do combate)",
    "maddox-combat-adjust": "Agente Maddox (ajustes no combate)",
    "maddox-sneak-attack": "Agente Maddox (ataque furtivo)",
    "maddox-sheet-restore": "Agente Maddox (fichas no reinício da campanha)",
    "maddox-scene-image": "Agente Maddox (imagens nas cenas)",
    "maddox-character-portrait": "Agente Maddox (retratos dos personagens)",
    "maddox-opex-interview": "Personagens Opex (entrevistas)",
    "maddox-opex-turn": "Personagens Opex (mesa)",
    "maddox-opex-combat": "Personagens Opex (combate)",
    "maddox-opex-npc": "NPCs Opex (narração)",
    "maddox-opex-npc-combat": "NPCs Opex (combate)",
    "maddox-opex-memory-reclassify": "Opex (reclassificação das memórias)",
    // Redator de termos (módulo Termos): a origem é a chave do agente (`legal-terms-interviewer`).
    [LEGAL_AI_AGENT.key]: "Redator de termos",
}

export function aiConsumptionOriginLabel(origin: string): string {
    return AI_CONSUMPTION_ORIGIN_LABELS[origin] ?? origin
}
