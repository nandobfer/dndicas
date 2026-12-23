import { createContext, useContext } from "react"
import type { JournalEntryKind } from "../../journal/constants"
import type { JournalEntryDto } from "../../journal/types"

/** Ações do mestre sobre as entradas (abre o editor, versões, exclusão); `null` para jogadores. */
export interface JournalMasterActions {
    create: (kind: JournalEntryKind) => void
    edit: (entry: JournalEntryDto) => void
    versions: (entry: JournalEntryDto) => void
    remove: (entry: JournalEntryDto) => void
    busy: boolean
}

export const JournalMasterContext = createContext<JournalMasterActions | null>(null)
export const useJournalMaster = () => useContext(JournalMasterContext)
