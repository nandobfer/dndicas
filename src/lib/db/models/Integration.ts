/**
 * Modelos da central de integrações (`integration_configs`, `integration_statuses`, `integration_logs` e
 * `integration_cron_jobs`): vêm da biblioteca `@nandobfer/integracoes` (DND-79), nas mesmas coleções e com o mesmo
 * formato de antes.
 */
export { Integration, IntegrationStatus, IntegrationLog, CronJobState, INTEGRATION_LOG_TTL_SECONDS, type IIntegration, type IIntegrationStatus, type IIntegrationLog, type ICronJobState } from "@nandobfer/integracoes/mongoose"
export { Integration as default } from "@nandobfer/integracoes/mongoose"
