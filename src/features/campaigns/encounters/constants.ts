/** Encontros prontos para jogar (DND-137): o plano que o mestre monta sobre um bloco de encontro do roteiro. Nada daqui chega aos jogadores. */

export const ENCOUNTER_LIMITS = {
    waves: 6,
    areas: 40,
    units: 100,
    party: 20,
    text: 600,
    name: 80,
    rounds: 50,
    alternatives: 12,
    /** Tempo previsto de uma saída, em minutos. */
    minutes: 240,
    /** Pedidos de iniciar e de reforço lembrados para devolver a mesma resposta. */
    runs: 20,
} as const

/** Orçamentos do SRD 5.2.1. */
export const DIFFICULTIES = ["low", "moderate", "high"] as const
export type Difficulty = (typeof DIFFICULTIES)[number]
/** Na ordem de leitura; as pontas não têm nome na regra. */
export const RATINGS = ["below", "low", "moderate", "high", "above"] as const
export type Rating = (typeof RATINGS)[number]
export const RATING_LABELS: Record<Rating, string> = { below: "Abaixo de Baixa", low: "Baixa", moderate: "Moderada", high: "Alta", above: "Acima de Alta" }

export const TERRAINS = ["neutral", "party", "enemies"] as const
export type Terrain = (typeof TERRAINS)[number]
export const TERRAIN_LABELS: Record<Terrain, string> = { neutral: "Não favorece ninguém", party: "Favorece o grupo", enemies: "Favorece os inimigos" }

export const SIDES = ["enemy", "ally", "neutral"] as const
export type Side = (typeof SIDES)[number]
export const SIDE_LABELS: Record<Side, string> = { enemy: "Inimigo", ally: "Aliado", neutral: "Neutro" }

export const AREA_KINDS = ["party", "entry", "obstacle", "hazard"] as const
export type AreaKind = (typeof AREA_KINDS)[number]
export const AREA_LABELS: Record<AreaKind, string> = { party: "Entrada do grupo", entry: "Entrada de reforço", obstacle: "Obstáculo", hazard: "Área de risco" }
export const AREA_COLORS: Record<AreaKind, string> = { party: "#38bdf8", entry: "#a78bfa", obstacle: "#94a3b8", hazard: "#f97316" }

export const OUTCOMES = ["defeated", "surrender", "retreat", "deal", "avoided", "objective", "ended"] as const
export type OutcomeKind = (typeof OUTCOMES)[number]
export const OUTCOME_LABELS: Record<OutcomeKind, string> = { defeated: "Derrotados", surrender: "Rendição", retreat: "Retirada", deal: "Acordo", avoided: "Evitado", objective: "Objetivo alcançado", ended: "Encerrado antes" }

/** Saídas do encontro (DND-177): formas de terminar, encurtar ou mudar a luta, só do mestre. */
export const ALTERNATIVE_KINDS = ["retreat", "surrender", "negotiation", "objective", "reinforcement", "ending"] as const
export type AlternativeKind = (typeof ALTERNATIVE_KINDS)[number]
export const ALTERNATIVE_LABELS: Record<AlternativeKind, string> = { retreat: "Retirada", surrender: "Rendição", negotiation: "Negociação", objective: "Objetivo alternativo", reinforcement: "Reforço opcional", ending: "Encerramento antecipado" }
/** O desfecho que cada saída sugere. Nulo: ela não termina o encontro, chama um reforço. */
export const ALTERNATIVE_OUTCOMES: Record<AlternativeKind, OutcomeKind | null> = { retreat: "retreat", surrender: "surrender", negotiation: "deal", objective: "objective", reinforcement: null, ending: "ended" }

/** Por que a IA não preparou as saídas. */
export const DRAFT_FAILURES = {
    provider: "A IA não respondeu. Tente de novo.",
    timeout: "A IA demorou demais para responder. Tente de novo.",
    invalid: "A IA devolveu uma resposta que não deu para usar. Tente de novo.",
    unavailable: "O agente “Estruturador de campanhas” não está disponível. Peça a quem administra o app para conferir a IA.",
    access: "A campanha mudou enquanto a IA respondia. Nada foi gravado.",
    interrupted: "A preparação foi interrompida no servidor e não recomeça sozinha. Tente de novo.",
    failed: "Não foi possível preparar as saídas. Tente de novo.",
} as const
export type DraftFailure = keyof typeof DRAFT_FAILURES

/** Cada criatura rola a sua ou uma rolagem serve a todas as iguais, como na regra. */
export const INITIATIVES = ["group", "single"] as const
export type InitiativeMode = (typeof INITIATIVES)[number]
