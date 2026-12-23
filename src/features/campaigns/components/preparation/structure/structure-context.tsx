"use client"

import { createContext, useContext } from "react"
import type { StructureActions } from "../../../hooks/useCampaignStructure"
import type { JournalMentionDto } from "../../../journal/types"
import type { StructureDto, StructureItemDto, StructureRunDto } from "../../../structure/dto"
import type { SourceRef } from "../../../structure/types"
import type { ProposalForm } from "../../../structure/view"

/** Mudanças ainda não salvas de um item. Ficam na tela, fora do painel: trocar de item ou de aba não as apaga. */
export interface ProposalDraft {
    form: ProposalForm
    /** Registros da campanha escolhidos agora, que a proposta salva ainda não cita. */
    picked: readonly JournalMentionDto[]
    /** O item como o mestre o via ao começar a escrever; se mudar por outra janela, ele é avisado antes de salvar. */
    base: string
}

export interface StructureScope {
    campaignId: string
    dto: StructureDto
    run: StructureRunDto
    /** Campanha ativa e do mestre. */
    editable: boolean
    running: boolean
    items: ReadonlyMap<string, StructureItemDto>
    /** Fichas da proposta e registros citados. */
    mentions: readonly JournalMentionDto[]
    known: ReadonlyMap<string, JournalMentionDto>
    actions: StructureActions
    open: (id: string | null) => void
    openSource: (ref: SourceRef) => void
    approve: (ids: string[]) => void
    drafts: ReadonlyMap<string, ProposalDraft>
    setDraft: (id: string, draft: ProposalDraft | null) => void
}

const Scope = createContext<StructureScope | null>(null)
export const StructureScopeProvider = Scope.Provider
export function useStructure(): StructureScope {
    const scope = useContext(Scope)
    if (!scope) throw new Error("Estruturação fora do contexto.")
    return scope
}
