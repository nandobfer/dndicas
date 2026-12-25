/**
 * Limites da coleta. O SDK descarta a série nova acima de 500 por processo, e o Prometheus recusa a resposta inteira acima
 * de 5.000 amostras, levando junto as métricas HTTP que já existiam. `tests/backend/telemetry/budget.test.ts` trava os dois.
 */
export const TELEMETRY_SERIES_LIMIT = 500
export const TELEMETRY_SCRAPE_SAMPLES_LIMIT = 5_000

/** Cota de Campanhas, com as séries do próprio SDK. O restante fica para as outras áreas (DND-123). */
export const CAMPAIGN_SERIES_QUOTA = 410
