import type { OpexToolContext } from "./tools/define"

export type OpexJournalRefs = NonNullable<OpexToolContext["journalRefs"]>

/** A resposta consultou o diário de alguma campanha (ou herdou uma consulta do histórico)? */
export const hasJournalRefs = (refs: OpexJournalRefs): boolean => refs.campaigns.size + refs.entries.size + refs.notes.size + refs.recordings.size + refs.analyses.size > 0
