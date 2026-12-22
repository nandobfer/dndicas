import type { JournalSearchGroup } from "@/features/campaign-shared/journal/SearchResults"
import type { JournalAlias } from "./aliases"
import type { JournalCatalogKind, JournalEntryKind, JournalEntryStatus, JournalVisibilityMode } from "./constants"

/** DTOs do diário das campanhas com mestre humano (DND-102). O jogador só recebe o que foi publicado para ele. */

export interface JournalRelationDto {
    entryId: string
    kind: JournalEntryKind
    title: string
    label: string
}

export interface JournalAttachmentDto {
    id: string
    name: string
    mime: string
    url: string
    thumbnailUrl: string | null
}

export interface JournalSubjectDto {
    kind: "character" | "npc"
    id: string
    name: string
}

export interface JournalSourceDto {
    kind: "recording"
    recordingId: string
    at: number | null
    lineId: string | null
    link: string
}

/** Só para o mestre: estado da publicação e visibilidade. */
export interface JournalEntryMasterDto {
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    published: boolean
    dirty: boolean
    version: number
    /** Revisão de edição (`If-Match`). O jogador não a recebe: ela muda a cada rascunho salvo. */
    revision: number
    /** Apelidos que os jogadores nunca recebem. */
    secretAliases: string[]
}

export interface JournalEntryDto {
    id: string
    kind: JournalEntryKind
    status: JournalEntryStatus | null
    title: string
    body: string
    tags: string[]
    /** Só os que não são secretos. */
    aliases: string[]
    relations: JournalRelationDto[]
    attachments: JournalAttachmentDto[]
    /** Ficha vinculada: só para o mestre; o jogador recebe sempre `null`, sem sinal de que ela existe. */
    subject: JournalSubjectDto | null
    /** Retrato da ficha para o mestre; para o jogador, a cópia feita na publicação. */
    portraitUrl: string | null
    sources: JournalSourceDto[]
    timeline: { order: number; label: string } | null
    publishedAt: string | null
    master?: JournalEntryMasterDto
}

/** Mesmo que `JournalEntryInput`, com os ids crus (editor do mestre). */
export interface JournalEntryDraftDto {
    id: string
    kind: JournalEntryKind
    status: JournalEntryStatus | null
    title: string
    body: string
    tags: string[]
    aliases: JournalAlias[]
    relations: { entryId: string; label: string }[]
    attachments: string[]
    subject: { kind: "character" | "npc"; id: string } | null
    /** Origem no catálogo (só o mestre); `name` é nulo quando o item saiu do catálogo. */
    catalog: { kind: JournalCatalogKind; id: string; name: string | null } | null
    sources: { kind: "recording"; recordingId: string; at: number | null; lineId: string | null }[]
    timeline: { order: number; label: string } | null
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    revision: number
}

export interface JournalEntryPage {
    items: JournalEntryDto[]
    next: string | null
}

export interface JournalVersionDto {
    version: number
    publishedAt: string
    correction: string
    title: string
}

export interface JournalStateDto {
    scene: string
    location: string
    situation: string
    pendingDecision: string
    publishedAt: string | null
    /** Só para o mestre: rascunho e se difere do publicado. */
    draft?: { scene: string; location: string; situation: string; pendingDecision: string; dirty: boolean; revision: number }
}

export interface JournalNoteDto {
    id: string
    title: string
    body: string
    entry: { id: string; kind: JournalEntryKind; title: string } | null
    sharedWithMaster: boolean
    /** `true` quando é a nota de outro membro compartilhada com o mestre (somente leitura). */
    shared: boolean
    author: string | null
    updatedAt: string
    revision: number
}

export interface JournalMemberOption {
    memberId: string
    name: string
}

export interface JournalSummaryDto {
    campaignId: string
    name: string
    color: string
    status: "active" | "archived"
    canEdit: boolean
    myMemberId: string
    counts: Record<JournalEntryKind, number> & { notes: number; images: number }
    state: JournalStateDto
    activeQuests: { id: string; title: string }[]
    /** Só para o mestre: os jogadores (destinatários possíveis). */
    members?: JournalMemberOption[]
}

export interface JournalSearchEntryHit {
    id: string
    kind: JournalEntryKind
    title: string
    status: JournalEntryStatus | null
    excerpt: string
    draft?: boolean
}

export interface JournalSearchNoteHit {
    id: string
    title: string
    excerpt: string
    shared: boolean
}

export interface JournalSearchDto {
    query: string
    entries: JournalSearchGroup<JournalSearchEntryHit>
    notes: JournalSearchGroup<JournalSearchNoteHit>
    state: { excerpt: string } | null
}

export interface JournalTimelineItem {
    id: string
    kind: JournalEntryKind
    title: string
    label: string
    order: number
    excerpt: string
}

export interface JournalGalleryItem {
    id: string
    entryId: string
    entryKind: JournalEntryKind
    entryTitle: string
    name: string
    url: string
    thumbnailUrl: string | null
}

export interface JournalSubjectOption {
    kind: "character" | "npc"
    id: string
    name: string
    /** Registro que já usa esta ficha: cada ficha pertence a um só. */
    entry: { id: string; title: string } | null
}
