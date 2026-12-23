"use client"

import { createContext, createElement, useContext, useMemo, type ReactNode } from "react"
import type { ChapterCommand } from "../../../chapters/schema"
import type { ChapterDto, ChapterPartDto } from "../../../chapters/dto"
import { chapterMentions, type PartDraft } from "../../../chapters/view"
import type { ChapterResult } from "../../../hooks/useCampaignChapters"
import type { SourceRef } from "../../../structure/types"
import { ProposalTextProvider, type ProposalTextScope } from "../structure/structure-context"

/** A revisão de um capítulo (DND-129): a proposta, o que se pode fazer com ela e o que ainda não foi salvo. */
export interface ChapterScope {
    campaignId: string
    dto: ChapterDto
    /** Campanha ativa e do mestre. */
    editable: boolean
    running: boolean
    busy: boolean
    parts: ReadonlyMap<string, ChapterPartDto>
    command: (command: ChapterCommand) => Promise<ChapterResult>
    redo: (id: string, guidance: string) => Promise<ChapterResult>
    open: (id: string | null) => void
    /** Sai da revisão e mostra um item na linha do tempo. */
    showItem: (id: string) => void
    drafts: ReadonlyMap<string, PartDraft>
    setDraft: (id: string, draft: PartDraft | null) => void
}

const Scope = createContext<ChapterScope | null>(null)

export function ChapterScopeProvider({ value, openSource, children }: { value: ChapterScope; openSource: (ref: SourceRef) => void; children: ReactNode }) {
    const { campaignId, dto, parts, open } = value
    const text = useMemo<ProposalTextScope>(() => {
        const mentions = chapterMentions(dto)
        // Só fichas abrem aqui dentro; o que já é registro do diário usa o cartão dele.
        const items = new Map([...parts].filter(([, part]) => !part.entryId))
        return { campaignId, items, mentions, known: new Map(mentions.map((entry) => [entry.id, entry])), sources: dto.sources, open, openSource }
    }, [campaignId, dto, parts, open, openSource])
    return createElement(Scope.Provider, { value }, createElement(ProposalTextProvider, { value: text }, children))
}

export function useChapter(): ChapterScope {
    const scope = useContext(Scope)
    if (!scope) throw new Error("Preparação do capítulo fora do contexto.")
    return scope
}
