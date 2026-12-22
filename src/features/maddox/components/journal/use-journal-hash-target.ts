"use client"

/** Âncora e busca do item aberto por link (DND-102: implementação em `campaign-shared/journal`). */
export {
    announceJournalHash,
    useJournalHash,
    useScrollToAnchor,
    useSeekAnchor,
    JOURNAL_HASH_EVENT as MADDOX_JOURNAL_HASH_EVENT,
    JOURNAL_SEEK_PAGES as MADDOX_JOURNAL_SEEK_PAGES,
} from "@/features/campaign-shared/journal/use-journal-hash-target"
