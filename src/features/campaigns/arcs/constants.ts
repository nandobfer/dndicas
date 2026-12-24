import type { StructureFailure } from "../structure/constants"

/** Arcos, tempo da história e relógios (DND-141). Só do mestre: nada daqui chega aos jogadores. Módulo puro. */

export const ARC_KINDS = ["main", "side", "character", "npc", "faction"] as const
export type ArcKind = (typeof ARC_KINDS)[number]
export const ARC_KIND_LABELS: Record<ArcKind, string> = { main: "Trama central", side: "Missão secundária", character: "Personagem", npc: "NPC", faction: "Facção" }

export const ARC_OUTCOMES = ["completed", "failed", "abandoned"] as const
export type ArcOutcome = (typeof ARC_OUTCOMES)[number]
export const ARC_OUTCOME_LABELS: Record<ArcOutcome, string> = { completed: "Concluído", failed: "Fracassado", abandoned: "Abandonado" }

export const SPAN_KINDS = ["travel", "rest", "session", "other"] as const
export type SpanKind = (typeof SPAN_KINDS)[number]
export const SPAN_KIND_LABELS: Record<SpanKind, string> = { travel: "Viagem", rest: "Entre sessões", session: "Sessão", other: "Outro" }

export const CERTAINTIES = ["exact", "approximate", "unknown"] as const
export type Certainty = (typeof CERTAINTIES)[number]
export const CERTAINTY_LABELS: Record<Certainty, string> = { exact: "Exata", approximate: "Aproximada", unknown: "Desconhecida" }

export const TRIGGER_KINDS = ["time", "fact", "clock"] as const
export type TriggerKind = (typeof TRIGGER_KINDS)[number]
export const TRIGGER_KIND_LABELS: Record<TriggerKind, string> = { time: "Tempo", fact: "Fato", clock: "Outro relógio" }

export const HOURS_IN_DAY = 24
export const ARC_LIMITS = {
    title: 160,
    text: 4000,
    note: 2000,
    quote: 400,
    segmentsMin: 2,
    segments: 12,
    triggers: 8,
    clocks: 80,
    spans: 1000,
    dates: 1000,
    periods: 40,
    periodDays: 1000,
    weekdays: 14,
    name: 60,
    year: 100_000,
    /** Maior trecho de tempo: cem anos de 365 dias. */
    hours: 24 * 365 * 100,
    /** Propostas na tela e vezes vencidas de um gatilho que uma leitura percorre. */
    review: 60,
    units: 2000,
    /** Partidas encerradas sem nenhum movimento para um arco contar como parado. */
    idlePlays: 3,
    /** Fatos sem mudar por este tempo antes de a IA ler. */
    quietMs: 120_000,
    /** O que uma leitura envia: partidas sem tempo lido, fatos novos e ideias por pedido. */
    readPlays: 12,
    readFacts: 60,
    ideas: 6,
} as const

export const ARC_STAGES = ["time", "triggers", "ideas"] as const
export type ArcStage = (typeof ARC_STAGES)[number]
export const ARC_STAGE_LABELS: Record<ArcStage, string> = { time: "Lendo quanto tempo passou", triggers: "Procurando fatos que movem os relógios", ideas: "Pensando em como o grupo pode participar" }

/** `waiting`: os fatos acabaram de mudar, e a leitura espera eles pararem. */
export const ARC_RUN_STATES = ["idle", "waiting", "running", "ready", "failed"] as const
export type ArcRunState = (typeof ARC_RUN_STATES)[number]

const RETRY = "Tente de novo: o que já ficou pronto é aproveitado, e tudo continua funcionando à mão."
export const ARC_FAILURES: Record<StructureFailure, string> = {
    unavailable: "O Estruturador de campanhas está desligado ou sem conexão. O tempo e os relógios continuam funcionando à mão.",
    provider: `O serviço de IA falhou. ${RETRY}`,
    timeout: `A IA demorou demais. ${RETRY}`,
    length: "A resposta da IA veio cortada, mesmo com o pedido no menor tamanho. Tente de novo.",
    size: "Há informação demais para o modelo do Estruturador de campanhas ler de uma vez. Peça a quem administra o Dndicas para escolher um modelo com contexto maior.",
    invalid: "A IA respondeu de um jeito que não dá para usar. Nada foi gravado. Tente de novo.",
    interrupted: "A resposta da IA se perdeu no caminho. O pedido pode ter sido cobrado, e tentar de novo pode gerar outra cobrança.",
    access: "A leitura parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "Ainda não há fatos confirmados para ler.",
    internal: "Algo deu errado. Tente de novo.",
}
