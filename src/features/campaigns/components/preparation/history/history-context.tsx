"use client"

import { createContext, useContext } from "react"
import type { HistoryActions } from "../../../hooks/useCampaignHistory"
import type { HistoryDto, HistoryItemDto, HistoryRunDto } from "../../../history/dto"
import type { HistorySource } from "../../../history/types"
import type { HistoryForm } from "./history-fields"

/** Mudanças ainda não salvas de um item. Ficam na tela, fora do painel: trocar de item ou de aba não as apaga. */
export interface HistoryItemDraft {
    form: HistoryForm
    /** Revisão do item quando o mestre começou a escrever. */
    base: number
}

export interface HistoryScope {
    campaignId: string
    dto: HistoryDto
    run: HistoryRunDto
    /** Campanha ativa, do mestre, e sem leitura em andamento. */
    editable: boolean
    items: ReadonlyMap<string, HistoryItemDto>
    actions: HistoryActions
    windowed: boolean
    open: (id: string | null) => void
    openSource: (source: HistorySource) => void
    openRecord: (entryId: string) => void
    /** `batch`: vários de uma vez, só o que tem fonte e não tem conflito. */
    approve: (ids: readonly string[], batch: boolean) => void
    withdraw: (what: { item: HistoryItemDto } | { batch: string }) => void
    drafts: ReadonlyMap<string, HistoryItemDraft>
    setDraft: (id: string, draft: HistoryItemDraft | null) => void
}
const Scope = createContext<HistoryScope | null>(null)
export const HistoryScopeProvider = Scope.Provider
export function useHistory(): HistoryScope {
    const scope = useContext(Scope)
    if (!scope) throw new Error("Histórico fora do contexto.")
    return scope
}
