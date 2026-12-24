import { Schema, model, models, type Model } from "mongoose"
import type { JournalAlias } from "../journal/aliases"
import type { JournalRelation } from "../journal/relations"
import type { JournalDetailField, JournalDetails } from "../journal/details"
import type { JournalCatalogKind, JournalEntryKind, JournalEntryStatus, JournalVisibilityMode } from "../journal/constants"

/**
 * Diário das campanhas com mestre humano (DND-102). A entrada tem o texto do mestre (`draft`) e a cópia limpa que os jogadores
 * leem (`publication`), refeita pelo servidor a cada gravação conforme `visibility` (DND-153). A leitura sempre passa por
 * `journalVisibilityFilter`.
 */

export type JournalSource =
    | { kind: "recording"; recordingId: string; at: number | null; lineId: string | null }
    /** Sessão jogada sem gravação naquele trecho (DND-132). Só o mestre a vê. */
    | { kind: "play"; playId: string; at: number | null; lineId: null }

export interface JournalEntryContent {
    status: JournalEntryStatus | null
    title: string
    body: string
    tags: string[]
    /** Ausente nas entradas anteriores à DND-103. Na publicação nunca há secretos. */
    aliases?: JournalAlias[]
    relations: JournalRelation[]
    attachments: string[]
    /** `name`, `portraitKey` e `portraitSource` (a imagem de onde a cópia saiu) só existem na publicação. */
    subject: { kind: "character" | "npc"; id: string; name?: string; portraitKey?: string | null; portraitSource?: string | null } | null
    /** Origem no catálogo de regras: privada do mestre, nunca vai para a publicação. Ausente nas entradas anteriores à DND-124. */
    catalog?: { kind: JournalCatalogKind; id: string } | null
    sources: JournalSource[]
    timeline: { order: number; label: string } | null
    /** Detalhes por tipo (DND-125). Na publicação, só os campos que o mestre compartilhou. */
    details?: JournalDetails | null
    /** Entradas citadas no texto, nas relações e nos detalhes (DND-125). */
    refs?: string[]
    /** Arquivos dos anexos e das imagens do texto: candidatos à galeria, que confere quais são imagens da campanha (DND-125). */
    images?: string[]
    /** Título, corpo, tags e apelidos sem acentos, para a busca. */
    search: string
}

/** Só do mestre: o texto publicado com os blocos ainda ocultos. "Revelar" parte dele, sem levar outras edições do rascunho. */
export interface JournalSealed {
    body: string
    /** Apelidos secretos no momento da publicação. */
    secrets: string[]
    attachments: string[]
}

export interface JournalPublication extends JournalEntryContent {
    kind: JournalEntryKind
    /** Sobe a cada mudança no que os jogadores leem. */
    version: number
    /** Última mudança no que os jogadores leem. */
    publishedAt: Date
    sealed?: JournalSealed | null
    /** Só do mestre: detalhes compartilhados nesta cópia, mesmo os vazios. Ausente nas cópias de antes da DND-153. */
    sharedFields?: JournalDetailField[]
}

export interface JournalEntryDoc {
    _id: import("mongoose").Types.ObjectId
    campaignId: string
    /** Tipo no texto do mestre (o do jogador está em `publication.kind`). */
    kind: JournalEntryKind
    draft: JournalEntryContent
    publication: JournalPublication | null
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    /** Já aconteceu na história: marca do mestre, independente de quem vê. Ausente só até a migração `journal-live-entries`. */
    happened?: boolean
    revision: number
    /** Os jogadores ainda leem o texto anterior. */
    dirty: boolean
    createdBy: string
    updatedBy: string
    operation: string
    deletedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const sourceFields = { _id: false, kind: String, recordingId: String, playId: String, at: Number, lineId: String }
const content = {
    status: { type: String, default: null },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    tags: { type: [String], default: [] },
    aliases: { type: [{ _id: false, name: String, secret: Boolean }], default: [] },
    // Sem valor padrão nos campos da DND-139: o que não foi escrito fica ausente.
    relations: {
        type: [{ _id: false, entryId: String, label: String, id: String, type: { type: String }, mutual: Boolean, context: String, doubtful: Boolean, hidden: Boolean, since: { type: sourceFields, default: undefined }, until: { type: sourceFields, default: undefined } }],
        default: [],
    },
    attachments: { type: [String], default: [] },
    subject: { type: { _id: false, kind: String, id: String, name: String, portraitKey: String, portraitSource: String }, default: null },
    sources: { type: [sourceFields], default: [] },
    timeline: { type: { _id: false, order: Number, label: String }, default: null },
    details: { type: Schema.Types.Mixed, default: null },
    // Sem valor padrão: a migração `journal-entry-refs` preenche o que falta.
    refs: { type: [String], default: undefined },
    images: { type: [String], default: undefined },
    search: { type: String, default: "" },
}

const entry = new Schema<JournalEntryDoc>(
    {
        campaignId: { type: String, required: true },
        kind: { type: String, required: true },
        draft: { type: new Schema({ ...content, catalog: { type: { _id: false, kind: String, id: String }, default: null } }, { _id: false }), required: true },
        publication: { type: new Schema({ ...content, kind: String, version: Number, publishedAt: Date, sealed: { type: Schema.Types.Mixed, default: null }, sharedFields: { type: [String], default: undefined } }, { _id: false }), default: null },
        visibility: { type: new Schema({ mode: { type: String, required: true }, memberIds: { type: [String], default: [] } }, { _id: false }), required: true },
        revision: { type: Number, default: 1 },
        // Sem valor padrão: a migração `journal-live-entries` preenche o que falta.
        happened: { type: Boolean },
        dirty: { type: Boolean, default: false },
        createdBy: { type: String, required: true },
        updatedBy: { type: String, required: true },
        operation: { type: String, required: true },
        deletedAt: { type: Date, default: null },
    },
    { timestamps: true, collection: "campaign_journal_entries", minimize: false },
)
entry.index({ campaignId: 1, kind: 1, deletedAt: 1, "publication.publishedAt": -1 })
entry.index({ campaignId: 1, "publication.kind": 1, deletedAt: 1, "publication.publishedAt": -1 })
entry.index({ campaignId: 1, "visibility.memberIds": 1 })
entry.index({ campaignId: 1, happened: 1, deletedAt: 1 })
entry.index({ campaignId: 1, "draft.subject.id": 1 })
entry.index({ campaignId: 1, "draft.relations.entryId": 1 })
entry.index({ campaignId: 1, "draft.refs": 1 })
entry.index({ campaignId: 1, "publication.refs": 1 })
entry.index({ campaignId: 1, "draft.images": 1 })
entry.index({ campaignId: 1, "publication.images": 1 })
entry.index({ campaignId: 1, createdBy: 1, operation: 1 }, { unique: true })

/** Texto que a entrada tinha antes de um salvamento. As de antes da DND-153 são as publicações, com a nota de correção. */
export interface JournalVersionDoc {
    campaignId: string
    entryId: string
    version: number
    snapshot: JournalEntryContent & { kind: JournalEntryKind }
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    correction: string
    publishedBy: string
    publishedAt: Date
    /** O salvamento que trocou este texto foi o de um item da revisão da sessão, e não o do mestre no diário. */
    byReview?: boolean
}

const version = new Schema<JournalVersionDoc>(
    {
        campaignId: { type: String, required: true },
        entryId: { type: String, required: true },
        version: { type: Number, required: true },
        snapshot: { type: Schema.Types.Mixed, required: true },
        visibility: { type: Schema.Types.Mixed, required: true },
        correction: { type: String, default: "" },
        publishedBy: { type: String, required: true },
        publishedAt: { type: Date, required: true },
        byReview: { type: Boolean, default: undefined },
    },
    { collection: "campaign_journal_entry_versions", minimize: false },
)
version.index({ campaignId: 1, entryId: 1, version: -1 }, { unique: true })

export interface JournalStateFields {
    scene: string
    location: string
    situation: string
    pendingDecision: string
}

export interface JournalStateDoc {
    campaignId: string
    draft: JournalStateFields
    publication: (JournalStateFields & { publishedAt: Date }) | null
    revision: number
    dirty: boolean
    updatedBy: string
}

const stateFields = { scene: { type: String, default: "" }, location: { type: String, default: "" }, situation: { type: String, default: "" }, pendingDecision: { type: String, default: "" } }
const state = new Schema<JournalStateDoc>(
    {
        campaignId: { type: String, required: true, unique: true },
        draft: { type: new Schema(stateFields, { _id: false }), required: true },
        publication: { type: new Schema({ ...stateFields, publishedAt: Date }, { _id: false }), default: null },
        revision: { type: Number, default: 1 },
        dirty: { type: Boolean, default: false },
        updatedBy: { type: String, required: true },
    },
    { timestamps: true, collection: "campaign_journal_state", minimize: false },
)

export interface JournalNoteDoc {
    _id: import("mongoose").Types.ObjectId
    campaignId: string
    memberId: string
    userId: string
    title: string
    body: string
    entryId: string | null
    sharedWithMaster: boolean
    search: string
    revision: number
    operation: string
    createdAt: Date
    updatedAt: Date
}

const note = new Schema<JournalNoteDoc>(
    {
        campaignId: { type: String, required: true },
        memberId: { type: String, required: true },
        userId: { type: String, required: true },
        title: { type: String, required: true },
        body: { type: String, default: "" },
        entryId: { type: String, default: null },
        sharedWithMaster: { type: Boolean, default: false },
        search: { type: String, default: "" },
        revision: { type: Number, default: 1 },
        operation: { type: String, required: true },
    },
    { timestamps: true, collection: "campaign_journal_notes", minimize: false },
)
note.index({ campaignId: 1, memberId: 1, updatedAt: -1 })
note.index({ campaignId: 1, sharedWithMaster: 1 })
note.index({ campaignId: 1, memberId: 1, operation: 1 }, { unique: true })

export const JournalEntries = (models.CampaignJournalEntry as Model<JournalEntryDoc>) || model<JournalEntryDoc>("CampaignJournalEntry", entry)
export const JournalVersions = (models.CampaignJournalVersion as Model<JournalVersionDoc>) || model<JournalVersionDoc>("CampaignJournalVersion", version)
export const JournalStates = (models.CampaignJournalState as Model<JournalStateDoc>) || model<JournalStateDoc>("CampaignJournalState", state)
export const JournalNotes = (models.CampaignJournalNote as Model<JournalNoteDoc>) || model<JournalNoteDoc>("CampaignJournalNote", note)
