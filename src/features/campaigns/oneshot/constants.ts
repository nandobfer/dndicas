/** "Preparar one-shot" (DND-174): a ordem das etapas que já existem, da ideia até a mesa. */

export const ONE_SHOT_STEPS = ["materials", "story", "chapters", "scripts", "resources"] as const
export type OneShotStep = (typeof ONE_SHOT_STEPS)[number]
export const ONE_SHOT_STEP_LABELS: Record<OneShotStep, string> = {
    materials: "Materiais",
    story: "História",
    chapters: "Aprofundamento",
    scripts: "Roteiros das sessões",
    resources: "Recursos da mesa",
}

/** `review`: espera uma decisão do mestre. `adjust`: algo mudou depois de pronto, e nada foi refeito. */
export const ONE_SHOT_STAGES = ["todo", "running", "review", "failed", "adjust", "done"] as const
export type OneShotStage = (typeof ONE_SHOT_STAGES)[number]
export const ONE_SHOT_STAGE_LABELS: Record<OneShotStage, string> = {
    todo: "A fazer",
    running: "Em andamento",
    review: "Espera você",
    failed: "Falhou",
    adjust: "Ajustar",
    done: "Pronto",
}

export const ONE_SHOT_RUN_STATES = ["running", "waiting", "done", "failed", "canceled"] as const
export type OneShotRunState = (typeof ONE_SHOT_RUN_STATES)[number]

/** Por que a rodada parou à espera do mestre. `budget`: a próxima etapa passaria do teto. `price`: há um teto e falta um preço para compará-lo. */
export const ONE_SHOT_PAUSES = ["review", "budget", "price"] as const
export type OneShotPause = (typeof ONE_SHOT_PAUSES)[number]

export const ONE_SHOT_LIMITS = { maxUsd: 100, attempts: 5 } as const
