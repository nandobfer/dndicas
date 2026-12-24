/** Conferência da sessão (DND-138): o que está pronto para jogar e o que "Preparar tudo" cuida. */

export const READY_KINDS = ["script", "cast", "place", "document", "encounter"] as const
export type ReadyKind = (typeof READY_KINDS)[number]
export const READY_KIND_LABELS: Record<ReadyKind, string> = { script: "Roteiro", cast: "Elenco", place: "Mapa e cena", document: "Documento", encounter: "Encontro" }

export const READY_STATES = ["failed", "adjust", "blocked", "missing", "review", "running", "ready"] as const
export type ReadyState = (typeof READY_STATES)[number]
export const READY_STATE_LABELS: Record<ReadyState, string> = {
    failed: "Falhou",
    adjust: "Ajustar",
    blocked: "Bloqueado",
    missing: "Ausente",
    review: "Aguardando conferência",
    running: "Preparando",
    ready: "Pronto",
}

/** Cada nível faz o que o anterior faz e mais um pouco. */
export const READY_LEVELS = ["narrative", "reuse", "full"] as const
export type ReadyLevel = (typeof READY_LEVELS)[number]
export const READY_LEVEL_LABELS: Record<ReadyLevel, string> = { narrative: "Narrativo", reuse: "Reuso", full: "Completo" }
export const READY_LEVEL_HINTS: Record<ReadyLevel, string> = {
    narrative: "Roteiro, registros e fichas. Nenhuma imagem.",
    reuse: "O narrativo, mais os mapas, as imagens e os retratos que já existem.",
    full: "O reuso, mais a geração do que faltar. A planta de cada mapa espera a sua aprovação antes da arte.",
}

export const RUN_STATES = ["running", "waiting", "done", "canceled"] as const
export type RunState = (typeof RUN_STATES)[number]
/** `sent`: está com a fila do próprio recurso; `waiting`: espera uma decisão do mestre; `skipped`: não foi feito, e a nota diz por quê. */
export const STEP_STATES = ["pending", "sent", "waiting", "done", "skipped", "failed"] as const
export type StepState = (typeof STEP_STATES)[number]
export const STEP_STATE_LABELS: Record<StepState, string> = { pending: "Na fila", sent: "Em andamento", waiting: "Espera você", done: "Pronto", skipped: "Ficou de fora", failed: "Falhou" }

export const READY_LIMITS = { maxUsd: 100, attempts: 5 } as const
export const SCRIPT_KEY = "script"
