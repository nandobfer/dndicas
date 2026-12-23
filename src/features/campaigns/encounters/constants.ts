/** Encontros prontos para jogar (DND-137): o plano que o mestre monta sobre um bloco de encontro do roteiro. Nada daqui chega aos jogadores. */

export const ENCOUNTER_LIMITS = {
    waves: 6,
    areas: 40,
    units: 100,
    party: 20,
    text: 600,
    name: 80,
    rounds: 50,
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

export const OUTCOMES = ["defeated", "surrender", "retreat", "deal", "avoided"] as const
export type OutcomeKind = (typeof OUTCOMES)[number]
export const OUTCOME_LABELS: Record<OutcomeKind, string> = { defeated: "Derrotados", surrender: "Rendição", retreat: "Retirada", deal: "Acordo", avoided: "Evitado" }

/** Cada criatura rola a sua ou uma rolagem serve a todas as iguais, como na regra. */
export const INITIATIVES = ["group", "single"] as const
export type InitiativeMode = (typeof INITIATIVES)[number]
