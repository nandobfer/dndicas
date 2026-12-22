import { withBasePath } from "@/lib/base-path"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { Assets } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { JournalEntries, JournalNotes, type JournalEntryContent, type JournalEntryDoc } from "../../models/journal"
import { campaignRoutes } from "../../routes"
import type { JournalEntryKind } from "../../journal/constants"
import { entryLink, noteLink } from "../../journal/links"
import type { JournalEntryDraftDto, JournalEntryDto } from "../../journal/types"
import { journalLinkTargets, rewriteJournalLinks, withoutJournalLinks } from "./markdown"
import { contentOf, kindOf, journalVisibilityFilter, noteVisibilityFilter, visibleRecordings, type JournalViewer } from "./visibility"

/**
 * DTOs do diário por lista explícita de campos (DND-102). O jogador recebe só a publicação; relações, links internos,
 * anexos, retrato e fontes passam pelo mesmo filtro de visibilidade do leitor (o que ele não vê vira texto puro ou some).
 */

/** Texto de busca: título, corpo (sem os destinos dos links internos), tags e apelidos, sem acentos. */
export const searchText = (content: Pick<JournalEntryContent, "title" | "body" | "tags" | "aliases">) =>
    foldAccents([content.title, withoutJournalLinks(content.body), ...content.tags, ...(content.aliases ?? []).map((alias) => alias.name)].join("\n"))

/** Ids citados nos links internos de um texto. */
export function linkTargets(text: string): { entries: string[]; notes: string[] } {
    const entries: string[] = []
    const notes: string[] = []
    for (const target of journalLinkTargets(text)) {
        if ("noteId" in target) notes.push(target.noteId)
        else entries.push(target.entryId)
    }
    return { entries, notes }
}

export interface VisibleRefs {
    entries: Map<string, { kind: JournalEntryKind; title: string }>
    notes: Set<string>
}

/** Normaliza os links internos (tipo atual da entrada) e troca por texto puro os que apontam para algo invisível ao leitor. */
export function rewriteLinks(text: string, refs: VisibleRefs): string {
    return rewriteJournalLinks(text, (target) => {
        if ("noteId" in target) return refs.notes.has(target.noteId) ? noteLink(target.noteId) : null
        const entry = refs.entries.get(target.entryId)
        return entry ? entryLink(entry.kind, target.entryId) : null
    })
}

/** Entradas e notas (entre os ids pedidos) que o leitor vê. */
export async function visibleRefs(viewer: JournalViewer, entryIds: string[], noteIds: string[]): Promise<VisibleRefs> {
    const entries = [...new Set(entryIds)].filter((id) => /^[a-f0-9]{24}$/.test(id))
    const notes = [...new Set(noteIds)].filter((id) => /^[a-f0-9]{24}$/.test(id))
    const [entryRows, noteRows] = await Promise.all([
        entries.length ? JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: entries } }).select({ kind: 1, "draft.title": 1, "publication.title": 1, "publication.kind": 1 }).lean() : [],
        notes.length ? JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: notes } }).select({ _id: 1 }).lean() : [],
    ])
    return {
        entries: new Map(entryRows.map((row) => [String(row._id), { kind: kindOf(row, viewer), title: (viewer.owner ? row.draft?.title : row.publication?.title) ?? "" }])),
        notes: new Set(noteRows.map((row) => String(row._id))),
    }
}

const fileUrl = (campaignId: string, entryId: string, assetId: string, thumbnail = false) => withBasePath(`/api/campaigns/${campaignId}/journal/entries/${entryId}/attachments/${assetId}${thumbnail ? "?thumbnail=1" : ""}`)
export const portraitUrl = (campaignId: string, entryId: string) => withBasePath(`/api/campaigns/${campaignId}/journal/entries/${entryId}/portrait`)
export const recordingLink = (campaignId: string, recordingId: string, at: number | null) => `${campaignRoutes.recording(campaignId, recordingId)}${at ? `?at=${at}` : ""}`

export async function entryDtos(viewer: JournalViewer, docs: JournalEntryDoc[]): Promise<JournalEntryDto[]> {
    const rows = docs.flatMap((doc) => {
        const content = contentOf(doc, viewer)
        return content ? [{ doc, content }] : []
    })
    const entryIds: string[] = []
    const noteIds: string[] = []
    const assetIds: string[] = []
    const characterIds: string[] = []
    const npcIds: string[] = []
    const recordingIds: string[] = []
    for (const { content } of rows) {
        const links = linkTargets(content.body)
        entryIds.push(...links.entries, ...content.relations.map((relation) => relation.entryId))
        noteIds.push(...links.notes)
        assetIds.push(...content.attachments)
        recordingIds.push(...content.sources.map((source) => source.recordingId))
        // O jogador recebe o título publicado e o retrato copiado na publicação; só o mestre lê os dados atuais da preparação.
        if (!viewer.owner) continue
        if (content.subject?.kind === "character") characterIds.push(content.subject.id)
        if (content.subject?.kind === "npc") npcIds.push(content.subject.id)
    }
    const [refs, assets, characters, npcs, recordings] = await Promise.all([
        visibleRefs(viewer, entryIds, noteIds),
        assetIds.length ? Assets.find({ _id: { $in: [...new Set(assetIds)] }, campaignId: viewer.campaignId, status: "ready" }).select({ name: 1, mime: 1, thumbnail: 1 }).lean() : [],
        characterIds.length ? Characters.find({ _id: { $in: characterIds }, campaignId: viewer.campaignId, active: true }).select({ "sheet.name": 1, portraitKey: 1 }).lean() : [],
        npcIds.length ? Npcs.find({ _id: { $in: npcIds }, campaignId: viewer.campaignId, active: true }).select({ "statBlock.name": 1, portraitKey: 1 }).lean() : [],
        visibleRecordings(viewer, recordingIds),
    ])
    const assetById = new Map(assets.map((asset) => [String(asset._id), asset]))
    const subjects = new Map<string, { name: string; portrait: boolean }>([
        ...characters.map((row) => [`character:${String(row._id)}`, { name: String((row.sheet as { name?: string } | undefined)?.name ?? "Personagem"), portrait: Boolean(row.portraitKey) }] as const),
        ...npcs.map((row) => [`npc:${String(row._id)}`, { name: String((row.statBlock as { name?: string } | undefined)?.name ?? "NPC"), portrait: Boolean(row.portraitKey) }] as const),
    ])

    return rows.map(({ doc, content }) => {
        const id = String(doc._id)
        // O nome e o id da ficha podem revelar quem é ("O Encapuzado" ligado à ficha do Duque): o jogador não recebe nenhum dos dois.
        const published = content.subject?.name ? { name: content.title, portrait: Boolean(content.subject.portraitKey) } : undefined
        const subject = !content.subject ? undefined : viewer.owner ? subjects.get(`${content.subject.kind}:${content.subject.id}`) : published
        const dto: JournalEntryDto = {
            id,
            kind: kindOf(doc, viewer),
            status: content.status ?? null,
            title: content.title,
            body: rewriteLinks(content.body, refs),
            tags: [...content.tags],
            aliases: (content.aliases ?? []).flatMap((alias) => (alias.secret ? [] : [alias.name])),
            relations: content.relations.flatMap((relation) => {
                const target = refs.entries.get(relation.entryId)
                return target && relation.entryId !== id ? [{ entryId: relation.entryId, kind: target.kind, title: target.title, label: relation.label }] : []
            }),
            attachments: content.attachments.flatMap((assetId) => {
                const asset = assetById.get(assetId)
                return asset ? [{ id: assetId, name: asset.name, mime: asset.mime, url: fileUrl(viewer.campaignId, id, assetId), thumbnailUrl: asset.thumbnail ? fileUrl(viewer.campaignId, id, assetId, true) : null }] : []
            }),
            subject: content.subject && subject ? { kind: content.subject.kind, ...(viewer.owner ? { id: content.subject.id } : {}), name: subject.name, portraitUrl: subject.portrait ? portraitUrl(viewer.campaignId, id) : null } : null,
            sources: content.sources.flatMap((source) =>
                recordings.has(source.recordingId) ? [{ kind: "recording" as const, recordingId: source.recordingId, at: source.at ?? null, lineId: source.lineId ?? null, link: recordingLink(viewer.campaignId, source.recordingId, source.at ?? null) }] : [],
            ),
            timeline: content.timeline ? { order: content.timeline.order, label: content.timeline.label } : null,
            publishedAt: doc.publication?.publishedAt ? new Date(doc.publication.publishedAt).toISOString() : null,
        }
        if (viewer.owner) dto.master = { visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] }, published: Boolean(doc.publication), dirty: doc.dirty, version: doc.publication?.version ?? 0, revision: doc.revision, secretAliases: (content.aliases ?? []).flatMap((alias) => (alias.secret ? [alias.name] : [])) }
        return dto
    })
}

/** Rascunho cru para o editor do mestre. */
export function entryDraftDto(doc: JournalEntryDoc, catalogName: string | null = null): JournalEntryDraftDto {
    const d = doc.draft
    return {
        id: String(doc._id),
        kind: doc.kind,
        status: d.status ?? null,
        title: d.title,
        body: d.body,
        tags: [...d.tags],
        aliases: (d.aliases ?? []).map((alias) => ({ name: alias.name, secret: alias.secret })),
        relations: d.relations.map((relation) => ({ entryId: relation.entryId, label: relation.label ?? "" })),
        attachments: [...d.attachments],
        subject: d.subject ? { kind: d.subject.kind, id: d.subject.id } : null,
        catalog: d.catalog ? { kind: d.catalog.kind, id: d.catalog.id, name: catalogName } : null,
        sources: d.sources.map((source) => ({ kind: "recording", recordingId: source.recordingId, at: source.at ?? null, lineId: source.lineId ?? null })),
        timeline: d.timeline ? { order: d.timeline.order, label: d.timeline.label ?? "" } : null,
        visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] },
        revision: doc.revision,
    }
}
