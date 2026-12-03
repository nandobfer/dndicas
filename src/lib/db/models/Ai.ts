/**
 * Dados de IA (DND-79): os modelos vêm do módulo `/ia` da biblioteca `@nandobfer/integracoes`, nas mesmas coleções de
 * antes (`ai_feature_settings`, configuração de cada agente; `ai_usage_logs`, uma linha por geração das features).
 * Os esquemas da biblioteca contêm os campos que o dndicas já gravava (e acrescentam `apiKeyId`).
 */
export { AiFeatureSetting, type IAiFeatureSetting } from "@nandobfer/integracoes/modules/integrations/ia/models/AiFeatureSetting"
export { AiUsageLog, type IAiUsageLog } from "@nandobfer/integracoes/modules/integrations/ia/models/AiUsageLog"
