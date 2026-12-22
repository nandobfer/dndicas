"use client"

import { useCallback, useMemo, useState } from "react"
import { createJournalNavigation, type JournalNavigationCore } from "@/features/campaign-shared/journal/navigation"
import type { MaddoxQuestStatus } from "../../constants"
import type { MaddoxJournalImageKind } from "../../journal-schemas"
import { journalHref, journalLocation, MADDOX_JOURNAL_DEFAULT_TAB, type JournalTarget, type MaddoxJournalNoteKind, type MaddoxJournalTab } from "./journal-links"


export type JournalQuestFilter = MaddoxQuestStatus | "todas"

/** Onde o diário está: aba, filtros e âncora do item aberto. */
export interface JournalNavigationState {
    tab: MaddoxJournalTab
    noteKind: MaddoxJournalNoteKind
    questFilter: JournalQuestFilter
    imageKind: MaddoxJournalImageKind
}

/**
 * Navegação do diário. A página guarda tudo na URL (`?aba=`, filtros e `#âncora`); a janela da mesa (DND-77) guarda em
 * estado local (`local`), para não mexer na URL da mesa: os links internos trocam a aba e destacam o item na própria janela.
 */
export interface JournalNavigation extends JournalNavigationState, JournalNavigationCore<JournalTarget> {
    selectTab: (tab: MaddoxJournalTab) => void
    selectNoteKind: (kind: MaddoxJournalNoteKind) => void
    selectQuestFilter: (filter: JournalQuestFilter) => void
    selectImageKind: (kind: MaddoxJournalImageKind) => void
}

/** Provedor, âncora e link genéricos (`campaign-shared/journal/navigation`, DND-102) com os links do Maddox (`journal-links.ts`). */
const kit = createJournalNavigation<JournalNavigation, JournalTarget>(journalHref)

export const JournalNavigationProvider = kit.Provider

/** Navegação atual; fora de um provedor (busca rápida da mesa) é `null` e os links levam à página do diário. */
export const useJournalNavigation = kit.useNavigation

export const INITIAL_JOURNAL_STATE: JournalNavigationState = { tab: MADDOX_JOURNAL_DEFAULT_TAB, noteKind: "evento", questFilter: "todas", imageKind: "todas" }

/** Navegação em estado local (janela do diário na mesa): começa na aba padrão a cada montagem. */
export function useLocalJournalNavigation(): JournalNavigation {
    const [state, setState] = useState<JournalNavigationState & { anchor: string }>({ ...INITIAL_JOURNAL_STATE, anchor: "" })
    const go = useCallback((target: JournalTarget) => {
        const location = journalLocation(target)
        setState((current) => ({ ...current, tab: location.tab, noteKind: location.noteKind ?? current.noteKind, questFilter: "todas", imageKind: "todas", anchor: location.anchor ?? "" }))
    }, [])
    return useMemo(
        () => ({
            ...state,
            local: true,
            selectTab: (tab) => setState((current) => ({ ...current, tab, noteKind: "evento", questFilter: "todas", imageKind: "todas", anchor: "" })),
            selectNoteKind: (noteKind) => setState((current) => ({ ...current, noteKind })),
            selectQuestFilter: (questFilter) => setState((current) => ({ ...current, questFilter })),
            selectImageKind: (imageKind) => setState((current) => ({ ...current, imageKind })),
            go,
        }),
        [state, go],
    )
}

/** Âncora do item aberto: o `#` da URL na página, o estado local na janela da mesa. */
export const useJournalAnchor = kit.useAnchor

/**
 * Link para um item do diário. Na página e fora do diário é um link comum (`journalHref`); na janela da mesa mantém o
 * `href` (abrir em nova aba continua levando à página), mas o clique troca a aba e destaca o item na própria janela.
 */
export const JournalTargetLink = kit.TargetLink
