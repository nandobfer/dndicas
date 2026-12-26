import { CAST_LIMITS } from "./constants"
import { issueText, sheetIssues } from "./issues"

/** Contas que não fecham na ficha escrita, em texto para o mestre. Nunca são um erro. Módulo puro. */
export const sheetWarnings = (...[block, life]: Parameters<typeof sheetIssues>): string[] => sheetIssues(block, life).map(issueText).slice(0, CAST_LIMITS.warnings)
