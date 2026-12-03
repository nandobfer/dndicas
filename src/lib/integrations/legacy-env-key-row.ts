/** Começo do nome da linha da chave do `.env` no chaveiro (módulo puro: servidor e tela). */
export const LEGACY_ENV_KEY_ROW_PREFIX = "Chave do .env ("

/**
 * Aviso que só a linha sintética da chave do `.env` carrega (`billingNotices` do DTO, que a lista do chaveiro mostra
 * em `data-slot="billing-notice"`). Os avisos das chaves gravadas são gerados pelo servidor e nunca têm este texto, e
 * o nome da chave é livre: por isso a tela reconhece a linha por ele, não pelo nome.
 */
export const LEGACY_ENV_KEY_ROW_NOTICE = "Lida do .env do servidor: somente leitura, sem ações aqui."
