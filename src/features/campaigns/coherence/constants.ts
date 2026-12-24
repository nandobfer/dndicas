import type { StructureFailure } from "../structure/constants"

/** Verificação de coerência e simulação de consequências (DND-143). Só do mestre: nada daqui chega aos jogadores. Módulo puro. */

export const COHERENCE_KINDS = ["unavailable", "duplicate", "time", "clue", "quest", "encounter", "secret", "knowledge"] as const
export type CoherenceKind = (typeof COHERENCE_KINDS)[number]
export const COHERENCE_KIND_LABELS: Record<CoherenceKind, string> = {
    unavailable: "NPC indisponível",
    duplicate: "Posse ou recompensa",
    time: "Distância e tempo",
    clue: "Pista inacessível",
    quest: "Missão ou marco inviável",
    encounter: "Encontro inadequado",
    secret: "Segredo exposto",
    knowledge: "Conhecimento e comportamento",
}

/** O que o achado é, separado de quanto ele pesa. `missing`: não dá para conferir, e nunca conta como erro. */
export const NATURES = ["contradiction", "intentional", "doubtful", "missing"] as const
export type Nature = (typeof NATURES)[number]
export const NATURE_LABELS: Record<Nature, string> = { contradiction: "Contradição", intentional: "Pode ser intencional", doubtful: "Fonte duvidosa", missing: "Faltam dados" }
export const NATURE_HINTS: Record<Nature, string> = {
    contradiction: "Dois dados confirmados não cabem juntos.",
    intentional: "Há um trecho que justifica.",
    doubtful: "A base é um rumor, uma relação duvidosa, uma data aproximada ou um texto que a IA não confirmou.",
    missing: "Não dá para conferir sem mais informação. Não conta como erro.",
}

export const SEVERITIES = ["blocks", "attention", "detail"] as const
export type Severity = (typeof SEVERITIES)[number]
export const SEVERITY_LABELS: Record<Severity, string> = { blocks: "Impede", attention: "Atenção", detail: "Detalhe" }

export const HYPOTHESIS_KINDS = ["being", "item", "scene", "path", "bond", "time"] as const
export type HypothesisKind = (typeof HYPOTHESIS_KINDS)[number]
export const HYPOTHESIS_LABELS: Record<HypothesisKind, string> = { being: "Alguém morre, some ou volta", item: "Um item muda de dono", scene: "Uma cena acontece ou é pulada", path: "O grupo escolhe um caminho", bond: "Um vínculo termina", time: "O tempo passa" }

export const IMPACT_GROUPS = ["direct", "indirect", "alternative", "uncertain"] as const
export type ImpactGroup = (typeof IMPACT_GROUPS)[number]
export const IMPACT_GROUP_LABELS: Record<ImpactGroup, string> = { direct: "Impactos diretos", indirect: "Impactos indiretos", alternative: "Caminhos alternativos", uncertain: "Incertezas" }

export const COHERENCE_LIMITS = {
    reason: 600,
    /** O ajuste que o mestre confirma ao encaminhar. */
    text: 1000,
    context: 1000,
    quote: 400,
    excerpt: 600,
    /** Itens de um pedido de ajuste. */
    targets: 20,
    /** Cenas, NPCs e missões lidos pela IA numa rodada; o resto espera a próxima. */
    readings: 40,
    /** Passos pelos vínculos a partir da hipótese. */
    depth: 3,
    impacts: 80,
    hours: 24 * 365 * 10,
} as const

export const COHERENCE_STAGES = ["scene", "npc", "quest", "simulation"] as const
export type CoherenceStage = (typeof COHERENCE_STAGES)[number]
export const COHERENCE_STAGE_LABELS: Record<CoherenceStage, string> = { scene: "Lendo as cenas", npc: "Conferindo o que os NPCs sabem", quest: "Lendo as etapas das missões", simulation: "Analisando a hipótese" }

export const COHERENCE_RUN_STATES = ["idle", "running", "ready", "failed"] as const
export type CoherenceRunState = (typeof COHERENCE_RUN_STATES)[number]

const RETRY = "Tente de novo: o que já ficou pronto é aproveitado, e as conferências das regras continuam valendo."
export const COHERENCE_FAILURES: Record<StructureFailure, string> = {
    unavailable: "O Estruturador de campanhas está desligado ou sem conexão. As conferências das regras continuam valendo.",
    provider: `O serviço de IA falhou. ${RETRY}`,
    timeout: `A IA demorou demais. ${RETRY}`,
    invalid: "A IA respondeu de um jeito que não dá para usar. Nada foi gravado. Tente de novo.",
    length: "A resposta da IA veio cortada, mesmo com o pedido no menor tamanho. Tente de novo.",
    size: "Há informação demais para o modelo do Estruturador de campanhas ler de uma vez. Peça a quem administra o Dndicas para escolher um modelo com contexto maior.",
    interrupted: "A resposta da IA se perdeu no caminho. O pedido pode ter sido cobrado, e tentar de novo pode gerar outra cobrança.",
    access: "A leitura parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "Não há cenas, NPCs nem missões para a IA ler.",
    internal: "Algo deu errado. Tente de novo.",
}
