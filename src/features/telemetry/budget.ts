/**
 * Limites da coleta. O SDK descarta a série nova acima do limite do processo, e o Prometheus recusa a resposta inteira acima de 5.000
 * amostras, levando junto as métricas HTTP que já existiam. Uma série de duração vale uma amostra por faixa, mais três: por isso o que
 * decide são as amostras, conferidas com folga. `tests/backend/telemetry/budget.test.ts` trava tudo.
 */
export const TELEMETRY_SCRAPE_SAMPLES_LIMIT = 5_000
export const TELEMETRY_SCRAPE_SAMPLES_BUDGET = 4_500

/** Cota de Campanhas, com as séries do próprio SDK (DND-108). A DND-165 trouxe 16 da Preparação, que tinha folga, a DND-167, outras 12, e a DND-172, 5; a DND-168 acrescentou 29. A DND-173 cortou resultados de duas operações da mesa que nunca saem, devolveu 16 à Preparação e acrescentou 3; a DND-171, 19, a DND-177, 15, a DND-176, 13, e a DND-178, 23. */
export const CAMPAIGN_SERIES_QUOTA = 554
/** Cota da Preparação (DND-147). A DND-171 acrescentou 28, a DND-177, 23, a DND-170, 50, a DND-169, 10, a DND-174, 26, a DND-175, 66, a DND-179, 8, a DND-180, 13, e a DND-181, 3. */
export const PREPARATION_SERIES_QUOTA = 1075 + 8 // maddox.plan
export const TELEMETRY_SERIES_LIMIT = CAMPAIGN_SERIES_QUOTA + PREPARATION_SERIES_QUOTA
