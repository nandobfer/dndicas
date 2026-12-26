/**
 * Limites da coleta. O SDK descarta a série nova acima do limite do processo, e o Prometheus recusa a resposta inteira acima de 5.000
 * amostras, levando junto as métricas HTTP que já existiam. Uma série de duração vale uma amostra por faixa, mais três: por isso o que
 * decide são as amostras, conferidas com folga. `tests/backend/telemetry/budget.test.ts` trava tudo.
 */
export const TELEMETRY_SCRAPE_SAMPLES_LIMIT = 5_000
export const TELEMETRY_SCRAPE_SAMPLES_BUDGET = 4_500

/** Cota de Campanhas, com as séries do próprio SDK (DND-108). A DND-165 trouxe 16 da Preparação, que tinha folga, e a DND-167, outras 12; a DND-168 acrescentou 29, e a DND-171, 16. */
export const CAMPAIGN_SERIES_QUOTA = 513
/** Cota da Preparação (DND-147). A DND-171 acrescentou 17. */
export const PREPARATION_SERIES_QUOTA = 849
export const TELEMETRY_SERIES_LIMIT = CAMPAIGN_SERIES_QUOTA + PREPARATION_SERIES_QUOTA
