/**
 * Consumo de IA por geração (`ai_consumption_logs`, fonte do painel de consumo de cada provedor). DND-79: o modelo
 * vem do módulo `/ia` da biblioteca `@nandobfer/integracoes`, na mesma coleção e com os campos de antes (mais a chave
 * que respondeu, a cobrança e o detalhe dos tokens).
 */
export { AiConsumption, type IAiConsumption } from "@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption"
