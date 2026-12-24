import type { Stage } from "./schema"

const MINUTE = 60_000
/** Prazo de cada etapa do Battlemaps (DND-156). A execução, a recuperação e o aviso na tela leem daqui. */
export const STAGE_TIMEOUT: Record<Stage, number> = { plan: 10 * MINUTE, image: 3 * MINUTE, detect: 3 * MINUTE, review: 3 * MINUTE }
/** Folga para a etapa se encerrar sozinha antes de ser dada como abandonada. */
export const RECOVERY_MARGIN = MINUTE
export const stageMinutes = (stage: Stage) => STAGE_TIMEOUT[stage] / MINUTE
/** O processo que cuidava da etapa caiu: nem o prazo nem a folga bastaram. */
export const isAbandoned = (stage: Stage, startedAt: Date, now = Date.now()) => now - startedAt.getTime() > STAGE_TIMEOUT[stage] + RECOVERY_MARGIN
