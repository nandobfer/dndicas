import type { ClientSession } from "mongoose"
import { withBasePath } from "@/lib/base-path"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { Maps } from "../../models/maps"
import { Assets } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { JournalEntries, JournalNotes, type JournalEntryContent, type JournalEntryDoc } from "../../models/journal"
import { JournalMoments } from "../../models/journal-moments"
import { campaignRoutes } from "../../routes"
import { HIDDEN_ALIAS, mentions, nameKey } from "../../journal/aliases"
import { bodyImages, withoutHiddenBlocks } from "../../journal/blocks"
import type { JournalEntryKind } from "../../journal/constants"
import { detailEntries, detailsOf, detailTexts, type JournalDetails } from "../../journal/details"
import { entryLink, noteLink } from "../../journal/links"
import { relationOf } from "../../journal/relations"
import { sourceOf } from "../../journal/sources"
import type { JournalAttachmentDto, JournalDetailsDto, JournalEntryDraftDto, JournalEntryDto, JournalMentionDto, JournalParticipantDto, JournalRelationDto, JournalSourceDto } from "../../journal/types"
import { secretNames } from "./blocks"
import { catalogImages, catalogNames } from "./catalog"
import { knowledgeAt, knownNames, type KnowledgeMoment } from "./knowledge-view"
import { journalLinkTargets, rewriteJournalLinks, withoutJournalLinks } from "./markdown"
import { subjectKey, subjectRef } from "./subjects"
import { contentOf, isPending, kindOf, journalVisibilityFilter, noteVisibilityFilter, publicOf, visibleRecordings, type JournalViewer } from "./visibility"

/**
 * DTOs do diário por lista explícita de campos (DND-102). O jogador recebe só a cópia pública; relações, links internos,
 * anexos, retrato e fontes passam pelo mesmo filtro de visibilidade do leitor (o que ele não vê vira texto puro ou some).
 */

/** Texto de busca: título, corpo (sem os destinos dos links internos), detalhes, tags e apelidos, sem acentos. */
export const searchText = (content: Pick<JournalEntryContent, "title" | "body" | "tags" | "aliases" | "details">) =>
    foldAccents([content.title, withoutJournalLinks(content.body), ...detailTexts(content.details), ...content.tags, ...(content.aliases ?? []).map((alias) => alias.name)].join("\n"))

/** Campos calculados de um conteúdo: a busca, as entradas que ele cita e os arquivos dele (candidatos à galeria). */
export const bodyIndex = (content: Pick<JournalEntryContent, "title" | "body" | "tags" | "aliases" | "details" | "relations" | "attachments">) => ({
    search: searchText(content),
    images: assetsOf(content),
    refs: [...new Set([...linkTargets(content.body).entries, ...content.relations.map((relation) => relation.entryId), ...detailEntries(content.details)])],
})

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

type RefDoc = Pick<JournalEntryDoc, "_id" | "kind" | "draft" | "publication" | "visibility">
export interface VisibleRefs {
    entries: Map<string, { kind: JournalEntryKind; title: string }>
    notes: Set<string>
    docs: RefDoc[]
}

/** Apelidos secretos das entradas citadas num texto, por entrada (só para retirá-los do que o jogador recebe). */
export async function targetSecrets(campaignId: string, text: string | string[], session: ClientSession | null = null): Promise<Map<string, string[]>> {
    return aliasSecrets(campaignId, [text].flat().flatMap((body) => linkTargets(body).entries), session)
}

/** Apelidos secretos de hoje das entradas pedidas; as que não têm nenhum ficam de fora. */
export async function aliasSecrets(campaignId: string, entryIds: string[], session: ClientSession | null = null): Promise<Map<string, string[]>> {
    const ids = [...new Set(entryIds)]
    if (!ids.length) return new Map()
    const rows = await JournalEntries.find({ campaignId, _id: { $in: ids }, "draft.aliases.secret": true }).select({ "draft.aliases": 1 }).session(session).lean()
    return new Map(rows.map((row) => [String(row._id), (row.draft.aliases ?? []).flatMap((alias) => (alias.secret ? [alias.name] : []))]))
}

/**
 * Normaliza os links internos (tipo atual da entrada) e troca por texto puro os que apontam para algo invisível ao leitor.
 * Com `secrets`, o rótulo que é apelido secreto do alvo dá lugar ao título publicado (ou a `[oculto]`, sem link).
 */
export function rewriteLinks(text: string, refs: Pick<VisibleRefs, "entries" | "notes">, secrets?: Map<string, string[]>): string {
    return rewriteJournalLinks(text, (target, label) => {
        if ("noteId" in target) return refs.notes.has(target.noteId) ? noteLink(target.noteId) : null
        const entry = refs.entries.get(target.entryId)
        const href = entry ? entryLink(entry.kind, target.entryId) : null
        if (secrets && (label.includes(HIDDEN_ALIAS) || secrets.get(target.entryId)?.some((name) => mentions(label, name)))) return { label: entry?.title ?? HIDDEN_ALIAS, href }
        return href
    })
}

/** Entradas e notas (entre os ids pedidos) que o leitor vê. */
export async function visibleRefs(viewer: JournalViewer, entryIds: string[], noteIds: string[]): Promise<VisibleRefs> {
    const entries = [...new Set(entryIds)].filter((id) => /^[a-f0-9]{24}$/.test(id))
    const notes = [...new Set(noteIds)].filter((id) => /^[a-f0-9]{24}$/.test(id))
    const content: Record<string, number> = viewer.owner ? { "draft.title": 1, "draft.status": 1, "draft.subject": 1, "publication.version": 1 } : { "publication.title": 1, "publication.kind": 1, "publication.status": 1, "publication.subject": 1 }
    const [entryRows, noteRows] = await Promise.all([
        entries.length ? JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: entries } }).select({ kind: 1, visibility: 1, ...content }).lean<RefDoc[]>() : [],
        notes.length ? JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: notes } }).select({ _id: 1 }).lean() : [],
    ])
    return {
        entries: new Map(entryRows.map((row) => [String(row._id), { kind: kindOf(row, viewer), title: contentOf(row, viewer)?.title ?? "" }])),
        notes: new Set(noteRows.map((row) => String(row._id))),
        docs: entryRows,
    }
}

/** Fichas vinculadas (nome e se há retrato), lidas só para o mestre: o jogador tem as cópias da publicação. */
async function loadSubjects(viewer: JournalViewer, docs: RefDoc[]) {
    const ids = (kind: "character" | "npc") => (viewer.owner ? [...new Set(docs.flatMap((doc) => (doc.draft?.subject?.kind === kind ? [doc.draft.subject.id] : [])))] : [])
    const [characterIds, npcIds] = [ids("character"), ids("npc")]
    const [characters, npcs] = await Promise.all([
        characterIds.length ? Characters.find({ _id: { $in: characterIds }, campaignId: viewer.campaignId, active: true }).select({ "sheet.name": 1, portraitKey: 1 }).lean() : [],
        npcIds.length ? Npcs.find({ _id: { $in: npcIds }, campaignId: viewer.campaignId, active: true }).select({ "statBlock.name": 1, portraitKey: 1 }).lean() : [],
    ])
    return new Map<string, { name: string; portrait: boolean }>([
        ...characters.map((row) => [`character:${String(row._id)}`, { name: String((row.sheet as { name?: string } | undefined)?.name ?? "Personagem"), portrait: Boolean(row.portraitKey) }] as const),
        ...npcs.map((row) => [`npc:${String(row._id)}`, { name: String((row.statBlock as { name?: string } | undefined)?.name ?? "NPC"), portrait: Boolean(row.portraitKey) }] as const),
    ])
}
type Subjects = Awaited<ReturnType<typeof loadSubjects>>

function mentionDto(viewer: JournalViewer, doc: RefDoc, subjects: Subjects): JournalMentionDto {
    const id = String(doc._id)
    const content = contentOf(doc, viewer)
    const portrait = content?.subject && (viewer.owner ? subjects.get(subjectKey(content.subject))?.portrait : content.subject.portraitKey)
    return { id, kind: kindOf(doc, viewer), title: content?.title ?? "", status: content?.status ?? null, portraitUrl: portrait ? portraitUrl(viewer, id) : null }
}

/** Badges de entradas que o leitor já vê (`docs` vem de uma consulta com o filtro de visibilidade). */
export async function mentionDtos(viewer: JournalViewer, docs: RefDoc[]): Promise<JournalMentionDto[]> {
    const subjects = await loadSubjects(viewer, docs)
    return docs.map((doc) => mentionDto(viewer, doc, subjects))
}

/** Textos avulsos (notas, situação atual) com os links do leitor e os badges de tudo o que citam. */
export async function projectTexts(viewer: JournalViewer, texts: string[], extraEntries: string[] = [], hideSecrets = false) {
    const targets = texts.map(linkTargets)
    const secrets = hideSecrets && !viewer.owner ? await targetSecrets(viewer.campaignId, texts) : undefined
    const refs = await visibleRefs(viewer, [...extraEntries, ...targets.flatMap((target) => target.entries)], targets.flatMap((target) => target.notes))
    const badges = new Map((await mentionDtos(viewer, refs.docs)).map((mention) => [mention.id, mention]))
    const images = await catalogImages(texts)
    return { refs, items: texts.map((text, index) => ({ text: rewriteLinks(text, refs, secrets), mentions: [...new Set(targets[index]!.entries)].flatMap((id) => badges.get(id) ?? []), ...imagesDto(images[index]!) })) }
}

/** Só vai na resposta quando há miniatura. */
const imagesDto = (images: Record<string, string>) => (Object.keys(images).length ? { catalogImages: images } : {})

/** Arquivos de uma entrada: os anexos e as imagens do texto. */
export const assetsOf = (content: Pick<JournalEntryContent, "attachments" | "body">) => [...new Set([...content.attachments, ...bodyImages(content.body)])]

/** Nomes citados que algum destinatário lerá sem ver a entrada de origem. */
function unseenBy(doc: JournalEntryDoc, refs: VisibleRefs): string[] {
    const { mode, memberIds } = doc.visibility
    if (mode === "master") return []
    const cited = new Set([...linkTargets(withoutHiddenBlocks(doc.draft.body)).entries])
    return refs.docs.flatMap((target) => {
        if (!cited.has(String(target._id))) return []
        const { visibility } = target
        const seen = publicOf(target) && (visibility.mode === "party" || (visibility.mode === "members" && mode === "members" && memberIds.every((id) => visibility.memberIds.includes(id))))
        return seen ? [] : [target.draft.title]
    })
}

/** A cópia do retrato para os jogadores não saiu: salvar de novo repete a tentativa. */
const portraitFailed = (doc: JournalEntryDoc) => Boolean(publicOf(doc)?.subject?.portraitSource && !publicOf(doc)?.subject?.portraitKey)

/** Pela visão de um jogador, o arquivo também é conferido com as permissões dele. */
const entryFile = ({ campaignId, memberId, inspected }: JournalViewer, entryId: string, file: string, query: string[] = []) => {
    const search = [...query, ...(inspected ? [`as=${memberId}`] : [])].join("&")
    return withBasePath(`/api/campaigns/${campaignId}/journal/entries/${entryId}/${file}${search ? `?${search}` : ""}`)
}
export const fileUrl = (viewer: JournalViewer, entryId: string, assetId: string, thumbnail = false) => entryFile(viewer, entryId, `attachments/${assetId}`, thumbnail ? ["thumbnail=1"] : [])
const portraitUrl = (viewer: JournalViewer, entryId: string) => entryFile(viewer, entryId, "portrait")
/** Nome do arquivo para o leitor: "duque-aldric.png" entregaria o apelido secreto. */
export function fileName(viewer: Pick<JournalViewer, "owner">, { name, mime }: { name: string; mime: string }, secrets: string[]): string {
    const words = name.replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    if (viewer.owner || !secrets.some((secret) => mentions(name, secret) || mentions(words, secret.replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")))) return name
    return mime.startsWith("image/") ? "Imagem" : "Arquivo"
}
export const recordingLink = (campaignId: string, recordingId: string, at: number | null) => `${campaignRoutes.recording(campaignId, recordingId)}${at ? `?at=${at}` : ""}`

const attachmentDto = (viewer: JournalViewer, entryId: string, asset: { _id: unknown; name: string; mime: string; thumbnail?: string | null }, secrets: string[] = []): JournalAttachmentDto => {
    const id = String(asset._id)
    return { id, name: fileName(viewer, asset, secrets), mime: asset.mime, url: fileUrl(viewer, entryId, id), thumbnailUrl: asset.thumbnail ? fileUrl(viewer, entryId, id, true) : null }
}
const loadAssets = async (viewer: JournalViewer, ids: string[]) =>
    new Map(ids.length ? (await Assets.find({ _id: { $in: [...new Set(ids)] }, campaignId: viewer.campaignId, status: "ready" }).select({ name: 1, mime: 1, thumbnail: 1 }).lean()).map((asset) => [String(asset._id), asset]) : [])

const monstersOf = (details: JournalDetails | null | undefined) => (details?.participants ?? []).flatMap((item) => (item.kind === "monster" ? [item.id] : []))

const monsterImages = (details: JournalDetails | null | undefined, monsters: Awaited<ReturnType<typeof catalogNames>>) =>
    Object.fromEntries(
        monstersOf(details).flatMap((id) => {
            const image = monsters.get(`monster:${id}`)?.image
            return image ? [[`Monstro:${id}`, image]] : []
        }),
    )

/** As épocas que o leitor pode ver. */
export const momentsFor = ({ campaignId, owner, memberId }: JournalViewer) => ({ campaignId, ...(owner ? {} : { closed: false, publication: { $ne: null }, readers: memberId }) })

export interface EntryDtoOptions {
    /** Encurta o texto antes de resolver o que ele cita (tooltip). */
    shorten?: (body: string) => string
    /** Época de cada documento: entra só o que a pessoa já sabia até ali. */
    until?: Map<JournalEntryDoc, KnowledgeMoment>
}
export async function entryDtos(viewer: JournalViewer, docs: JournalEntryDoc[], { shorten, until }: EntryDtoOptions = {}): Promise<JournalEntryDto[]> {
    const rows = docs.flatMap((doc) => {
        const content = contentOf(doc, viewer)
        return content ? [{ doc, content, body: shorten ? shorten(content.body) : content.body }] : []
    })
    const links = rows.map(({ body }) => linkTargets(body))
    const momentOf = (doc: JournalEntryDoc) => until?.get(doc)?.session ?? null
    const moments = new Map(rows.map(({ doc }) => [momentOf(doc), until?.get(doc)] as const))
    const mapIds = viewer.owner ? rows.flatMap(({ content }) => content.details?.map ?? []) : []
    const [refs, secrets, assets, recordings, monsters, maps, pictures, past, knowledge] = await Promise.all([
        visibleRefs(viewer, rows.flatMap(({ content }, i) => [...links[i]!.entries, ...content.relations.map((relation) => relation.entryId), ...detailEntries(content.details)]), links.flatMap((link) => link.notes)),
        // O apelido pode ter virado secreto depois da publicação: o rótulo é conferido em toda leitura.
        viewer.owner ? undefined : targetSecrets(viewer.campaignId, rows.map(({ body }) => body)),
        loadAssets(viewer, rows.flatMap(({ content, body }) => assetsOf({ attachments: content.attachments, body }))),
        visibleRecordings(viewer, rows.flatMap(({ content }) => content.sources.flatMap((source) => (source.kind === "recording" ? [source.recordingId] : [])))),
        catalogNames(rows.flatMap(({ content }) => monstersOf(content.details).map((id) => ({ kind: "monster" as const, id })))),
        mapIds.length ? Maps.find({ campaignId: viewer.campaignId, status: "active", _id: { $in: mapIds } }).select({ name: 1 }).lean() : [],
        catalogImages(rows.map(({ body }) => body)),
        rows.length ? JournalMoments.distinct("entryId", { ...momentsFor(viewer), entryId: { $in: rows.map(({ doc }) => String(doc._id)) } }) : [],
        knowledgeAt(viewer, [...moments.values()], [...new Set(rows.map(({ doc }) => String(doc._id)))]),
    ])
    const subjects = await loadSubjects(viewer, [...rows.map(({ doc }) => doc), ...refs.docs])
    const badges = new Map(refs.docs.map((doc) => [String(doc._id), mentionDto(viewer, doc, subjects)]))
    const remembered = new Set(past.map(String))
    const mapNames = new Map(maps.map((map) => [String(map._id), map.name]))

    const detailsDto = (details: JournalDetails | null | undefined): JournalDetailsDto | null => {
        if (!details) return null
        const dto: JournalDetailsDto = {
            location: badges.get(details.location ?? "") ?? null,
            bond: details.bond,
            motivation: details.motivation,
            roleplay: details.roleplay,
            steps: details.steps.map(({ text, done }) => ({ text, done })),
            reward: details.reward,
            scope: details.scope ?? null,
            rarity: details.rarity,
            holder: badges.get(details.holder ?? "") ?? null,
            map: details.map && mapNames.has(details.map) ? { id: details.map, name: mapNames.get(details.map)! } : null,
            participants: details.participants.flatMap(({ kind, id, count }): JournalParticipantDto[] => {
                if (kind === "entry") return badges.has(id) ? [{ count, entry: badges.get(id)! }] : []
                const monster = monsters.get(`monster:${id}`)
                return monster ? [{ count, monster: { id, name: monster.name } }] : []
            }),
        }
        return viewer.owner ? { ...dto, shared: [...details.shared] } : dto
    }

    return rows.map(({ doc, content, body }, index) => {
        const id = String(doc._id)
        // Até a existência de uma ficha pode revelar algo ("O Encapuzado" ligado à ficha do Duque): o vínculo é só do mestre, e o
        // jogador recebe apenas o retrato publicado, sem saber de onde veio.
        const sheet = viewer.owner && content.subject ? subjects.get(subjectKey(content.subject)) : undefined
        const hidden = secretNames(doc.draft)
        const file = (assetId: string) => {
            const asset = assets.get(assetId)
            return asset ? [attachmentDto(viewer, id, asset, hidden)] : []
        }
        const known = knowledge[[...moments.keys()].indexOf(momentOf(doc))]!.get(id) ?? []
        const aliases = (content.aliases ?? []).flatMap((alias) => (alias.secret ? [] : [alias.name]))
        const named = new Set([content.title, ...aliases].map(nameKey))
        const dto: JournalEntryDto = {
            id,
            kind: kindOf(doc, viewer),
            status: content.status ?? null,
            title: content.title,
            body: rewriteLinks(body, refs, secrets),
            tags: [...content.tags],
            // Para o mestre, a identidade revelada continua entre os apelidos secretos.
            aliases: viewer.owner ? aliases : [...aliases, ...knownNames(known).filter((name) => !named.has(nameKey(name)))],
            relations: content.relations.flatMap((row): JournalRelationDto[] => {
                const target = refs.entries.get(row.entryId)
                if (!target || row.entryId === id || (row.hidden && !viewer.owner)) return []
                const { entryId, label, id: relationId, type, mutual, doubtful, hidden, until } = relationOf(row)
                return [{ entryId, kind: target.kind, title: target.title, label, ...(relationId ? { id: relationId } : {}), ...(type ? { type } : {}), ...(mutual ? { mutual } : {}), ...(doubtful ? { doubtful } : {}), ...(until ? { ended: true as const } : {}), ...(hidden ? { hidden } : {}) }]
            }),
            attachments: content.attachments.flatMap(file),
            mentions: [...new Set([...links[index]!.entries, ...content.relations.map((relation) => relation.entryId)])].flatMap((target) => badges.get(target) ?? []),
            images: bodyImages(body).flatMap(file),
            ...imagesDto({ ...pictures[index], ...monsterImages(content.details, monsters) }),
            details: detailsDto(content.details),
            subject: content.subject && sheet ? { ...subjectRef(content.subject), name: sheet.name } : null,
            portraitUrl: mentionDto(viewer, doc, subjects).portraitUrl,
            sources: content.sources.flatMap((source): JournalSourceDto[] => {
                // A sessão sem gravação leva à revisão, que é do mestre.
                if (source.kind === "play") return viewer.owner ? [{ ...sourceOf(source), link: campaignRoutes.analysis(viewer.campaignId, source.playId) }] : []
                return recordings.has(source.recordingId) ? [{ ...sourceOf(source), link: recordingLink(viewer.campaignId, source.recordingId, source.at ?? null) }] : []
            }),
            ...(remembered.has(id) ? { moments: true as const } : {}),
            ...(known.length ? { knowledge: known.map((item) => item.dto) } : {}),
            // Um salto na ordem diria ao jogador que há algo oculto no meio.
            timeline: viewer.owner ? (content.timeline ? { order: content.timeline.order, label: content.timeline.label } : null) : content.timeline?.label ? { label: content.timeline.label } : null,
            publishedAt: publicOf(doc)?.publishedAt ? new Date(publicOf(doc)!.publishedAt).toISOString() : null,
        }
        if (viewer.owner)
            dto.master = {
                visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] },
                pending: isPending(doc),
                happened: Boolean(doc.happened),
                revision: doc.revision,
                secretAliases: (content.aliases ?? []).flatMap((alias) => (alias.secret ? [alias.name] : [])),
                unseen: unseenBy(doc, refs),
                portraitFailed: portraitFailed(doc),
            }
        return dto
    })
}

/** Texto cru para o editor do mestre, com os badges e as imagens do que ele cita. */
export async function entryDraftDto(viewer: JournalViewer, doc: JournalEntryDoc): Promise<JournalEntryDraftDto> {
    const d = doc.draft
    const details = detailsOf(doc.kind, d.details)
    const [refs, assets, names, map, [pictures]] = await Promise.all([
        visibleRefs(viewer, [...linkTargets(d.body).entries, ...d.relations.map((relation) => relation.entryId), ...detailEntries(details)], []),
        loadAssets(viewer, bodyImages(d.body)),
        catalogNames([...(d.catalog ? [d.catalog] : []), ...monstersOf(details).map((id) => ({ kind: "monster" as const, id }))]),
        details?.map ? Maps.findOne({ campaignId: viewer.campaignId, status: "active", _id: details.map }).select({ name: 1 }).lean() : null,
        catalogImages([d.body]),
    ])
    const id = String(doc._id)
    return {
        id,
        kind: doc.kind,
        status: d.status ?? null,
        title: d.title,
        body: d.body,
        tags: [...d.tags],
        aliases: (d.aliases ?? []).map((alias) => ({ name: alias.name, secret: alias.secret })),
        relations: d.relations.map(relationOf),
        attachments: [...d.attachments],
        subject: d.subject ? subjectRef(d.subject) : null,
        catalog: d.catalog ? { kind: d.catalog.kind, id: d.catalog.id, name: names.get(`${d.catalog.kind}:${d.catalog.id}`)?.name ?? null } : null,
        sources: d.sources.map(sourceOf),
        timeline: d.timeline ? { order: d.timeline.order, label: d.timeline.label ?? "" } : null,
        details,
        mapName: map?.name ?? null,
        mentions: await mentionDtos(viewer, refs.docs),
        images: bodyImages(d.body).flatMap((assetId) => (assets.has(assetId) ? [attachmentDto(viewer, id, assets.get(assetId)!)] : [])),
        ...imagesDto({ ...pictures, ...monsterImages(details, names) }),
        monsters: Object.fromEntries(monstersOf(details).map((monster) => [monster, names.get(`monster:${monster}`)?.name ?? ""])),
        visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] },
        happened: Boolean(doc.happened),
        pending: isPending(doc),
        unseen: unseenBy(doc, refs),
        portraitFailed: portraitFailed(doc),
        revision: doc.revision,
    }
}
