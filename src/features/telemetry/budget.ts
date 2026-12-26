/**
 * Limites da coleta. O SDK descarta a série nova acima do limite do processo, e o Prometheus recusa a resposta inteira acima de 5.000
 * amostras, levando junto as métricas HTTP que já existiam. Uma série de duração vale uma amostra por faixa, mais três: por isso o que
 * decide são as amostras, conferidas com folga. `tests/backend/telemetry/budget.test.ts` trava tudo.
 */
export const TELEMETRY_SCRAPE_SAMPLES_LIMIT = 5_000
export const TELEMETRY_SCRAPE_SAMPLES_BUDGET = 4_500

/** Cota de Campanhas, com as séries do próprio SDK (DND-108). A DND-168 acrescentou 29; a DND-173 devolveu 16 à Preparação: duas operações da mesa reservavam resultados que nunca saem. */
export const CAMPAIGN_SERIES_QUOTA = 481
/** Cota da Preparação (DND-147). */
export const PREPARATION_SERIES_QUOTA = 848
export const TELEMETRY_SERIES_LIMIT = CAMPAIGN_SERIES_QUOTA + PREPARATION_SERIES_QUOTA
