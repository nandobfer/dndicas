import { campaignRoutes } from "../routes"
import { CAMPAIGN_JOURNAL_DEFAULT_TAB, CAMPAIGN_JOURNAL_TABS, JOURNAL_ENTRY_KINDS, JOURNAL_KIND_TAB, JOURNAL_NOTE_KINDS, type CampaignJournalTab, type JournalEntryKind, type JournalNoteKind } from "./constants"

/**
 * Fonte única dos links do diário das campanhas (DND-102): aba, filtro e âncora de cada alvo. Componentes, mensagens,
 * o Agente Opex e o servidor usam este módulo; nenhum lugar monta URL do diário à mão.
 */

/** Aba de `?aba=`; valor desconhecido (inclusive aba removida) cai na aba padrão. */
export const parseJournalTab = (value: string | null | undefined): CampaignJournalTab => ((CAMPAIGN_JOURNAL_TABS as readonly string[]).includes(value ?? "") ? (value as CampaignJournalTab) : CAMPAIGN_JOURNAL_DEFAULT_TAB)

export const parseNoteKind = (value: string | null | undefined): JournalNoteKind | null => ((JOURNAL_NOTE_KINDS as readonly string[]).includes(value ?? "") ? (value as JournalNoteKind) : null)

export const journalAnchor = { entry: (id: string) => `entrada-${id}`, note: (id: string) => `nota-${id}`, image: (id: string) => `imagem-${id}` }

export type CampaignJournalTarget = { tab: CampaignJournalTab } | { entryId: string; kind: JournalEntryKind } | { noteId: string } | { imageId: string }

export interface CampaignJournalLocation {
    tab: CampaignJournalTab
    noteKind: JournalNoteKind | null
    anchor: string | null
}

export function journalLocation(target: CampaignJournalTarget = { tab: CAMPAIGN_JOURNAL_DEFAULT_TAB }): CampaignJournalLocation {
    if ("entryId" in target) {
        const tab = JOURNAL_KIND_TAB[target.kind]
        return { tab, noteKind: tab === "anotacoes" ? (target.kind as JournalNoteKind) : null, anchor: journalAnchor.entry(target.entryId) }
    }
    if ("noteId" in target) return { tab: "notas", noteKind: null, anchor: journalAnchor.note(target.noteId) }
    if ("imageId" in target) return { tab: "galeria", noteKind: null, anchor: journalAnchor.image(target.imageId) }
    return { tab: target.tab, noteKind: null, anchor: null }
}

export function journalHref(campaignId: string, target?: CampaignJournalTarget): string {
    const { tab, noteKind, anchor } = journalLocation(target)
    const query = [tab !== CAMPAIGN_JOURNAL_DEFAULT_TAB ? `aba=${tab}` : null, noteKind ? `tipo=${noteKind}` : null].filter(Boolean).join("&")
    return `${campaignRoutes.journal(campaignId)}${query ? `?${query}` : ""}${anchor ? `#${anchor}` : ""}`
}

/**
 * Link interno no Markdown das entradas e das respostas do agente: `#diario:<tipo>:<id>` (entrada) e `#diario-nota:<id>`
 * (nota pessoal). São fragmentos (o Markdown não descarta, ao contrário de um protocolo próprio). O servidor normaliza o
 * tipo e troca por texto puro o link de algo que o leitor não vê.
 */
export const ENTRY_LINK_PREFIX = "#diario:"
export const NOTE_LINK_PREFIX = "#diario-nota:"
/** Imagem do diário dentro do texto (DND-125): `![legenda](#diario-imagem:<id do asset>)`. */
export const IMAGE_LINK_PREFIX = "#diario-imagem:"

export const entryLink = (kind: JournalEntryKind, id: string) => `${ENTRY_LINK_PREFIX}${kind}:${id}`
export const noteLink = (id: string) => `${NOTE_LINK_PREFIX}${id}`
export const imageLink = (id: string) => `${IMAGE_LINK_PREFIX}${id}`

const OBJECT_ID = /^[a-f0-9]{24}$/

/** Asset de uma imagem do diário no texto (ou `null`). */
export function parseJournalImage(href: string | null | undefined): string | null {
    const value = href?.toLowerCase() ?? ""
    const id = value.startsWith(IMAGE_LINK_PREFIX) ? value.slice(IMAGE_LINK_PREFIX.length) : ""
    return OBJECT_ID.test(id) ? id : null
}

/** Alvo de um link interno do diário (ou `null` se não for um). Aceita `#diario:<id>` sem o tipo (o servidor completa). */
export function parseJournalLink(href: string | null | undefined): { entryId: string; kind: JournalEntryKind | null } | { noteId: string } | null {
    if (!href) return null
    if (href.startsWith(NOTE_LINK_PREFIX)) {
        const id = href.slice(NOTE_LINK_PREFIX.length)
        return OBJECT_ID.test(id) ? { noteId: id } : null
    }
    if (!href.startsWith(ENTRY_LINK_PREFIX)) return null
    const parts = href.slice(ENTRY_LINK_PREFIX.length).split(":")
    const id = parts.at(-1) ?? ""
    if (!OBJECT_ID.test(id) || parts.length > 2) return null
    const kind = parts.length === 2 ? parts[0] : null
    if (kind !== null && !(JOURNAL_ENTRY_KINDS as readonly string[]).includes(kind)) return null
    return { entryId: id, kind: kind as JournalEntryKind | null }
}

/** Momento de uma fonte gravada (`h:mm:ss` ou `mm:ss` desde o início) em ms: vazio = `null`; formato inválido = `undefined`. */
export function parseSourceOffset(value: string): number | null | undefined {
    if (!value.trim()) return null
    const match = /^(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)$/.exec(value.trim())
    if (!match || (match[1] !== undefined && Number(match[2]) > 59)) return undefined
    return (Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000
}
