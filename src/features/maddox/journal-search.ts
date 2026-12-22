/**
 * Busca do Diário da campanha (Maddox 9). A implementação é comum aos diários de campanha e fica em
 * `campaign-shared/journal/search.ts` (DND-102); este módulo reexporta para os importadores do Maddox.
 */
export { accentInsensitivePattern, accentInsensitiveRegex, excerptAround, foldAccents, plainText, stripCatalogMarkup, JOURNAL_EXCERPT_CHARS as MADDOX_JOURNAL_EXCERPT_CHARS } from "@/features/campaign-shared/journal/search"
