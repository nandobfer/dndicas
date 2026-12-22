"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { CatalogDetailsContext } from "@/features/rules/components/entity-preview-tooltip"
import type { JournalEntryKind } from "../../../journal/constants"
import type { CampaignJournalTarget } from "../../../journal/links"
import type { JournalAttachmentDto, JournalMentionDto, JournalPreviewDto } from "../../../journal/types"
import { CampaignJournalNavigationProvider, useCampaignJournalNavigation } from "../journal-navigation"

export type EntitySheet = NonNullable<JournalPreviewDto["sheet"]>
export interface CatalogEntity {
    id: string
    type: string
    label: string
}

/** Quem abre janelas de detalhes por cima da tela atual, sem desmontar o que está embaixo (editor, diário, mesa). */
export interface EntityDetails {
    openEntry: (id: string, kind: JournalEntryKind) => void
    openCatalog: (entity: CatalogEntity) => void
    openSheet: (sheet: EntitySheet) => void
    /** `null` para jogadores e campanha arquivada. */
    edit: ((id: string) => void) | null
    /** Há um editor aberto: a mesa fica atrás dele e não recebe tokens. */
    editing: boolean
}

export const EntityDetailsContext = createContext<EntityDetails | null>(null)
export const useEntityDetails = () => useContext(EntityDetailsContext)

/**
 * Dentro de um editor ou de uma janela de detalhes, os links de entradas e do catálogo abrem outra janela por cima em vez de
 * navegar: o texto e a seleção de baixo continuam como estavam.
 */
export function StackedDetails({ editing = false, children }: { /** Há texto sendo escrito aqui: a mesa atrás não recebe tokens. */ editing?: boolean; children: ReactNode }) {
    const outer = useEntityDetails()
    const details = useMemo(() => (outer && editing ? { ...outer, editing: true } : outer), [outer, editing])
    const navigation = useCampaignJournalNavigation()
    const value = useMemo(
        () =>
            details && navigation
                ? {
                      ...navigation,
                      local: true,
                      go: (target: CampaignJournalTarget) => ("entryId" in target ? details.openEntry(target.entryId, target.kind) : navigation.go(target)),
                  }
                : null,
        [details, navigation],
    )
    const content = value ? <CampaignJournalNavigationProvider value={value}>{children}</CampaignJournalNavigationProvider> : children
    if (!details) return <>{content}</>
    return (
        <EntityDetailsContext.Provider value={details}>
            <CatalogDetailsContext.Provider value={details.openCatalog}>{content}</CatalogDetailsContext.Provider>
        </EntityDetailsContext.Provider>
    )
}

interface Mentions {
    find: (id: string) => JournalMentionDto | undefined
    missing: (id: string) => boolean
    image: (id: string) => JournalAttachmentDto | undefined
    /** Miniatura de uma entidade do catálogo. */
    catalogImage: (type: string, id: string) => string | undefined
}
const MentionsContext = createContext<Mentions | null>(null)
export const useJournalMentions = () => useContext(MentionsContext)

const NONE: readonly never[] = []

/** Dados dos badges e imagens de um texto já filtrado pelo servidor: o que não veio aqui não existe mais para o leitor. */
export function JournalMentionsProvider({ mentions, images = NONE, catalogImages, missing, children }: { mentions: readonly JournalMentionDto[]; images?: readonly JournalAttachmentDto[]; /** Por `Tipo:id`; sem elas, valem as do texto em volta. */ catalogImages?: Readonly<Record<string, string>>; /** No editor, só o que já faltava ao abrir conta como apagado. */ missing?: ReadonlySet<string>; children: ReactNode }) {
    const outer = useJournalMentions()?.catalogImage
    const value = useMemo<Mentions>(() => {
        const byId = new Map(mentions.map((mention) => [mention.id, mention]))
        const files = new Map(images.map((image) => [image.id, image]))
        return { find: (id) => byId.get(id), missing: (id) => (missing ? missing.has(id) && !byId.has(id) : !byId.has(id)), image: (id) => files.get(id), catalogImage: (type, id) => catalogImages?.[`${type}:${id}`] ?? outer?.(type, id) }
    }, [mentions, images, catalogImages, missing, outer])
    return <MentionsContext.Provider value={value}>{children}</MentionsContext.Provider>
}

/** Dentro do resumo de uma entrada: um bloco "Ficha" aparece só como menção, para A → B → A não se abrir sem fim. */
export const InsidePreviewContext = createContext(false)

/** Destinos que um editor aberto oferece às menções do seu texto (menu "Adicionar às relações"). */
export const MentionTargetsContext = createContext<{ addRelation: (entry: { id: string; kind: JournalEntryKind; title: string }) => void } | null>(null)
