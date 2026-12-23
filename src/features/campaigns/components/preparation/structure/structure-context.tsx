"use client"

import { createContext, createElement, useContext, useMemo, type ReactNode } from "react"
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

/** O que os textos de uma proposta precisam para mostrar menções e fontes: serve à campanha inteira e à de um capítulo (DND-129). */
export interface ProposalTextScope {
    campaignId: string
    /** Fichas da proposta, que abrem nela mesma. */
    items: ReadonlyMap<string, Pick<StructureItemDto, "status">>
    mentions: readonly JournalMentionDto[]
    known: ReadonlyMap<string, JournalMentionDto>
    sources: StructureDto["sources"]
    open: (id: string | null) => void
    openSource: (ref: SourceRef) => void
}
const TextScope = createContext<ProposalTextScope | null>(null)
export const ProposalTextProvider = TextScope.Provider
export function useProposalText(): ProposalTextScope {
    const scope = useContext(TextScope)
    if (!scope) throw new Error("Texto de proposta fora do contexto.")
    return scope
}

const Scope = createContext<StructureScope | null>(null)
export function StructureScopeProvider({ value, children }: { value: StructureScope; children: ReactNode }) {
    const { campaignId, items, mentions, known, open, openSource } = value
    const { sources } = value.dto
    const text = useMemo<ProposalTextScope>(() => ({ campaignId, items, mentions, known, sources, open, openSource }), [campaignId, items, mentions, known, sources, open, openSource])
    return createElement(Scope.Provider, { value }, createElement(TextScope.Provider, { value: text }, children))
}
export function useStructure(): StructureScope {
    const scope = useContext(Scope)
    if (!scope) throw new Error("Estruturação fora do contexto.")
    return scope
}
