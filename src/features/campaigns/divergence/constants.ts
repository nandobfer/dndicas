import type { StructureFailure } from "../structure/constants"

/** Divergências entre a história vivida e o que a mesa tinha preparado (DND-133). Só do mestre. Módulo puro. */

export const DIVERGENCE_KINDS = ["anticipation", "postponement", "omission", "substitution", "invalidation", "branch", "world", "relation", "convergence"] as const
export type DivergenceKind = (typeof DIVERGENCE_KINDS)[number]
export const DIVERGENCE_LABELS: Record<DivergenceKind, string> = {
    anticipation: "Antecipação",
    postponement: "Adiamento",
    omission: "Omissão",
    substitution: "Substituição",
    invalidation: "Invalidação",
    branch: "Ramificação",
    world: "Mudança do mundo",
    relation: "Mudança de relação",
    convergence: "Convergência",
}

/** Quanto aquilo pesa na história, sem dizer nada sobre a preparação. */
export const RELEVANCES = ["high", "medium", "low"] as const
export type Relevance = (typeof RELEVANCES)[number]
export const RELEVANCE_LABELS: Record<Relevance, string> = { high: "Alta", medium: "Média", low: "Baixa" }

/** `review`: já preparado e ainda não jogado. `context`: só sugerido, e será preparado já sabendo do que mudou. */
export const IMPACTS = ["review", "context", "none"] as const
export type Impact = (typeof IMPACTS)[number]
export const IMPACT_LABELS: Record<Impact, string> = { review: "Pode precisar de revisão", context: "Receberá o contexto ao ser preparado", none: "Sem impacto na preparação" }

/** `sure` vem das regras ou do mestre; a IA nunca passa de `likely`. */
export const CONFIDENCES = ["sure", "likely", "possible"] as const
export type Confidence = (typeof CONFIDENCES)[number]
export const CONFIDENCE_LABELS: Record<Confidence, string> = { sure: "Confirmada", likely: "Provável", possible: "Possível" }

/** Situação de um item do plano diante do que se jogou. `ahead`: não jogado; `skipped`: o mestre deixou de lado. */
export const UNIT_STATES = ["lived", "ahead", "postponed", "skipped", "unknown"] as const
export type UnitState = (typeof UNIT_STATES)[number]
export const UNIT_STATE_LABELS: Record<UnitState, string> = { lived: "Vivido", ahead: "Ainda não jogado", postponed: "Adiado", skipped: "Pulado pelo mestre", unknown: "Sem registro" }

/** O que um fato fez com um item do plano: foi ele, ocupou o lugar dele ou contradiz o que ele supõe. */
export const MATCH_WAYS = ["is", "replaces"] as const
export type MatchWay = (typeof MATCH_WAYS)[number]
export const MATCH_WAY_LABELS: Record<MatchWay, string> = { is: "Foi este item", replaces: "Ocupou o lugar dele" }

export const VERDICTS = ["dismissed", "accepted"] as const
export type Verdict = (typeof VERDICTS)[number]

export const DIVERGENCE_LIMITS = {
    text: 600,
    title: 140,
    /** Itens oferecidos à IA de uma vez; os mais próximos do ponto atual vêm antes. */
    candidates: 160,
    facts: 60,
    changes: 60,
    chapters: 12,
    /** Fatos sem mudar por este tempo antes de a IA ler. */
    quietMs: 120_000,
} as const

export const DIVERGENCE_STAGES = ["match", "effects"] as const
export type DivergenceStage = (typeof DIVERGENCE_STAGES)[number]
export const DIVERGENCE_STAGE_LABELS: Record<DivergenceStage, string> = { match: "Ligando os improvisos ao plano", effects: "Procurando efeitos nos próximos capítulos" }

export const DIVERGENCE_STAGE_NAMES: Record<DivergenceStage, string> = { match: "Ligações com o plano", effects: "Efeitos por capítulo" }

/** `waiting`: os fatos acabaram de mudar, e a leitura espera eles pararem. */
export const DIVERGENCE_RUN_STATES = ["idle", "waiting", "running", "ready", "failed"] as const
export type DivergenceRunState = (typeof DIVERGENCE_RUN_STATES)[number]

const RETRY = "Tente de novo: o que já ficou pronto é aproveitado, e as divergências das regras continuam valendo."
export const DIVERGENCE_FAILURES: Record<StructureFailure, string> = {
    unavailable: "O Estruturador de campanhas está desligado ou sem conexão. As divergências das regras continuam valendo.",
    provider: `O serviço de IA falhou. ${RETRY}`,
    timeout: `A IA demorou demais. ${RETRY}`,
    length: "A resposta da IA veio cortada, mesmo com o pedido no menor tamanho. Tente de novo.",
    size: "Há informação demais para o modelo do Estruturador de campanhas ler de uma vez. Peça a quem administra o Dndicas para escolher um modelo com contexto maior.",
    invalid: "A IA respondeu de um jeito que não dá para usar. Tente de novo.",
    interrupted: "A resposta da IA se perdeu no caminho. O pedido pode ter sido cobrado, e tentar de novo pode gerar outra cobrança.",
    access: "A análise parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "Ainda não há fatos confirmados para comparar.",
    internal: "Algo deu errado. Tente de novo.",
}
