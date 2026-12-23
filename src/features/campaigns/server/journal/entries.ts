import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect, recordAudit } from "@/lib/db"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"
import { copyFile } from "@/lib/storage/s3"
import { CampaignModel, MemberModel } from "../../models"
import { Maps } from "../../models/maps"
import { Assets } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { sessions } from "../../models/recordings"
import { JournalEntries, JournalVersions, type JournalEntryContent, type JournalEntryDoc } from "../../models/journal"
import { hideAliases, mentions } from "../../journal/aliases"
import { detailsOf, detailEntries, mapDetailTexts, sharedDetails } from "../../journal/details"
import { catalogKindOf, JOURNAL_LIMITS, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import type { JournalEntryInput } from "../../journal/schema"
import type { JournalEntryDraftDto, JournalEntryPage, JournalVersionDto } from "../../journal/types"
import { missing, requireActiveCampaign } from "../access"
import { cleanup } from "../covers"
import { maskLabels, publicAttachments, publicText, sealedOf, secretNames } from "./blocks"
import { catalogNames } from "./catalog"
import { assetsOf, bodyIndex, entryDraftDto, entryDtos, targetSecrets } from "./dto"
import { normalizeBody } from "./mentions"
import { withoutJournalLinks } from "./markdown"
import { notifyJournal } from "./realtime"
import { subjectIds, subjectKey, subjectRef } from "./subjects"
import { journalVisibilityFilter, kindField, loadViewer, recentSort, recordingFilter, type JournalViewer } from "./visibility"

/** Entradas do diário (DND-102): rascunho do mestre, publicação, versões, restauração e exclusão lógica. */

export const conflict = () => new DomainError(409, "A entrada mudou desde que você abriu. Atualize e confira antes de salvar.", "REVISION_CONFLICT")
export const ownerOnly = () => new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY")
const invalid = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")

/** Transação do mestre: revalida dono, vínculo e campanha ativa dentro da sessão. */
export async function ownerTransaction<T>(campaignId: string, userId: string, fn: (viewer: JournalViewer, session: ClientSession) => Promise<T>): Promise<T> {
    await dbConnect()
    return mongoose.connection.transaction(async (session) => {
        const viewer = await loadViewer(campaignId, userId, session)
        if (!viewer.owner) throw ownerOnly()
        requireActiveCampaign(viewer.status)
        return fn(viewer, session)
    })
}

/** Conteúdo do rascunho com as referências conferidas; `removed` são os nomes que viraram texto. */
async function contentFrom(viewer: JournalViewer, input: JournalEntryInput, before: JournalEntryDoc | null, session: ClientSession): Promise<{ content: JournalEntryContent; removed: string[] }> {
    const { body, removed } = await normalizeBody(viewer.campaignId, input.body, before?.draft ?? null, session)
    const base = {
        status: input.status,
        title: input.title,
        body,
        tags: [...new Set(input.tags)],
        aliases: input.aliases,
        relations: input.relations,
        attachments: [...new Set(input.attachments)],
        subject: input.subject,
        catalog: input.catalog,
        details: detailsOf(input.kind, input.details),
        sources: input.sources,
        timeline: input.timeline,
    }
    return { content: { ...base, ...bodyIndex(base) }, removed }
}

type Subject = JournalEntryContent["subject"]
const sameSubject = (a: Subject | undefined, b: Subject | undefined) => (a ? subjectKey(a) : null) === (b ? subjectKey(b) : null)

/**
 * Uma ficha da mesa pertence a um só registro. Roda quando o vínculo muda e incrementa a revisão da campanha: duas gravações
 * simultâneas da mesma ficha colidem, e a segunda, refeita, encontra a primeira.
 */
export async function claimSubject(viewer: Pick<JournalViewer, "campaignId">, subject: NonNullable<Subject>, selfId: string | null, session: ClientSession) {
    const other = await JournalEntries.findOne({ campaignId: viewer.campaignId, deletedAt: null, "draft.subject.id": subjectIds([subject.id]), "draft.subject.kind": subject.kind, ...(selfId ? { _id: { $ne: selfId } } : {}) })
        .select({ "draft.title": 1 })
        .session(session)
        .lean<Pick<JournalEntryDoc, "_id" | "draft">>()
    if (other) throw new DomainError(409, `Esta ficha já pertence ao registro “${other.draft.title}”.`, "SUBJECT_LINKED", { entryId: String(other._id) })
    await CampaignModel.updateOne({ _id: viewer.campaignId }, { $inc: { revision: 1 } }, { session })
}

/**
 * Confere que as referências do rascunho existem nesta campanha (outra campanha nunca passa). Relação, vínculo e origem que
 * já estavam no rascunho podem ter sido removidos depois: não impedem salvar outra alteração.
 */
async function checkReferences(viewer: JournalViewer, input: JournalEntryInput, before: JournalEntryDoc | null, session: ClientSession) {
    const selfId = before ? String(before._id) : null
    const relations = [...new Set(input.relations.map((relation) => relation.entryId))].filter((id) => id !== selfId)
    if (relations.length !== input.relations.filter((relation) => relation.entryId !== selfId).length) throw invalid("Há relações repetidas.")
    const kept = new Set(before?.draft.relations.map((relation) => relation.entryId.toLowerCase()))
    const added = relations.filter((id) => !kept.has(id))
    if (added.length && (await JournalEntries.countDocuments({ campaignId: viewer.campaignId, deletedAt: null, _id: { $in: added } }).session(session)) !== added.length) throw invalid("Uma relação aponta para uma entrada que não existe mais.")
    const assets = [...new Set(input.attachments)]
    if (assets.length && (await Assets.countDocuments({ campaignId: viewer.campaignId, status: "ready", _id: { $in: assets } }).session(session)) !== assets.length) throw invalid("Um anexo não está mais na biblioteca da campanha.")
    if (input.subject && !sameSubject(input.subject, before?.draft.subject)) {
        const model = input.subject.kind === "character" ? Characters : Npcs
        if (!(await (model as typeof Npcs).exists({ _id: input.subject.id, campaignId: viewer.campaignId, active: true }).session(session))) throw invalid("O personagem ou NPC vinculado não existe mais.")
        await claimSubject(viewer, input.subject, selfId, session)
    }
    const catalog = input.catalog
    if (catalog && (catalog.kind !== before?.draft.catalog?.kind || catalog.id !== before.draft.catalog.id.toLowerCase()) && !(await catalogNames([catalog], session)).size) throw invalid("Esta origem não está mais no catálogo.")
    // Mesma regra das relações: só o que foi acrescentado agora precisa existir.
    const details = detailsOf(input.kind, input.details)
    const cited = new Set(detailEntries(before?.draft.details))
    const entries = [...new Set(detailEntries(details))].filter((id) => !cited.has(id))
    if (entries.length && (await JournalEntries.countDocuments({ campaignId: viewer.campaignId, deletedAt: null, _id: { $in: entries } }).session(session)) !== entries.length) throw invalid("Um detalhe aponta para uma entrada que não existe mais.")
    const fought = new Set((before?.draft.details?.participants ?? []).map((item) => item.id))
    const monsters = [...new Set((details?.participants ?? []).flatMap((item) => (item.kind === "monster" && !fought.has(item.id) ? [item.id] : [])))]
    if (monsters.length && (await catalogNames(monsters.map((id) => ({ kind: "monster" as const, id })), session)).size !== monsters.length) throw invalid("Um participante não está mais no catálogo.")
    if (details?.map && details.map !== before?.draft.details?.map && !(await Maps.exists({ _id: details.map, campaignId: viewer.campaignId, status: "active" }).session(session))) throw invalid("Este mapa não está mais na campanha.")
    const recordings = [...new Set(input.sources.map((source) => source.recordingId))]
    if (recordings.length && (await sessions().countDocuments({ ...recordingFilter(viewer), _id: { $in: recordings } }, { session })) !== recordings.length) throw invalid("Uma sessão gravada citada não está disponível.")
    const members = [...new Set(input.visibility.memberIds)]
    if (input.visibility.mode === "members" && (await MemberModel.countDocuments({ campaignId: viewer.campaignId, status: "joined", role: "player", _id: { $in: members } }).session(session)) !== members.length) throw invalid("Um destinatário não participa mais da campanha.")
}

const visibilityOf = (input: JournalEntryInput) => ({ mode: input.visibility.mode, memberIds: input.visibility.mode === "members" ? [...new Set(input.visibility.memberIds)] : [] })

async function audit(viewer: JournalViewer, entryId: string, acao: AcaoAuditoriaTipo, action: string, extra: Record<string, unknown> = {}) {
    // Só ids, ação e versão: título e corpo nunca entram na auditoria nem nos logs.
    await recordAudit({ userId: viewer.userId, entidade: "EntradaDiarioCampanha", entidadeId: entryId, acao, depois: { campaignId: viewer.campaignId, action, ...extra } })
}

export interface EntryListOptions {
    kinds?: JournalEntryKind[]
    status?: JournalEntryStatus | null
    cursor?: string | null
    limit?: number
}

export async function listEntries(viewer: JournalViewer, options: EntryListOptions = {}): Promise<JournalEntryPage> {
    const limit = Math.min(JOURNAL_LIMITS.page, Math.max(1, options.limit ?? JOURNAL_LIMITS.page))
    const skip = Math.max(0, Number(options.cursor) || 0)
    const statusField = viewer.owner ? "draft.status" : "publication.status"
    const filter = {
        ...journalVisibilityFilter(viewer),
        ...(options.kinds?.length ? { [kindField(viewer)]: { $in: options.kinds } } : {}),
        ...(options.status ? { [statusField]: options.status } : {}),
    }
    const docs = await JournalEntries.find(filter).sort(recentSort(viewer)).skip(skip).limit(limit + 1).lean<JournalEntryDoc[]>()
    return { items: await entryDtos(viewer, docs.slice(0, limit)), next: docs.length > limit ? String(skip + limit) : null }
}

export async function findVisibleEntry(viewer: JournalViewer, entryId: string) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const doc = await JournalEntries.findOne({ ...journalVisibilityFilter(viewer), _id: entryId }).lean<JournalEntryDoc>()
    if (!doc) throw missing()
    return doc
}

/** `onEntry` recebe o documento de onde a resposta saiu, como em `searchJournal`. */
export async function getEntry(viewer: JournalViewer, entryId: string, onEntry?: (doc: JournalEntryDoc) => void) {
    const doc = await findVisibleEntry(viewer, entryId)
    const [dto] = await entryDtos(viewer, [doc])
    if (!dto) throw missing()
    onEntry?.(doc)
    return dto
}

export async function getEntryDraft(viewer: JournalViewer, entryId: string) {
    if (!viewer.owner) throw missing()
    return entryDraftDto(viewer, await findVisibleEntry(viewer, entryId))
}

/** Rascunho atualizado que toda ação do mestre devolve. */
export const entryResult = async (campaignId: string, userId: string, entryId: string): Promise<JournalEntryDraftDto> => getEntryDraft(await loadViewer(campaignId, userId), entryId)
const withRemoved = (dto: JournalEntryDraftDto, removed: string[]) => (removed.length ? { ...dto, removedLinks: removed } : dto)

/** Cria dentro de uma transação do mestre já aberta. A mesma operação devolve a entrada já criada. `entryId` é a identidade reservada antes (DND-128). */
export async function createEntryIn(viewer: JournalViewer, session: ClientSession, operation: string, input: JournalEntryInput, entryId?: string) {
    const { campaignId, userId } = viewer
    const existing = await JournalEntries.findOne({ campaignId, createdBy: userId, operation }).session(session).lean<JournalEntryDoc>()
    if (existing) return { id: String(existing._id), created: false, removed: [] }
    await checkReferences(viewer, input, null, session)
    const { content, removed } = await contentFrom(viewer, input, null, session)
    const [doc] = await JournalEntries.create(
        [{ ...(entryId ? { _id: entryId } : {}), campaignId, kind: input.kind, draft: content, publication: null, visibility: visibilityOf(input), revision: 1, dirty: true, createdBy: userId, updatedBy: userId, operation, deletedAt: null }],
        { session },
    )
    return { id: String(doc!._id), created: true, removed }
}

/** Auditoria e aviso da criação, depois do commit. */
export async function entryCreated(viewer: JournalViewer, entryId: string) {
    await audit(viewer, entryId, "CRIAR", "criar")
    await notifyJournal(viewer.campaignId, viewer.ownerId, { kind: "owner" })
}

export async function createEntry(campaignId: string, userId: string, operation: string, input: JournalEntryInput) {
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => ({ viewer, ...(await createEntryIn(viewer, session, operation, input)) }))
    if (result.created) await entryCreated(result.viewer, result.id)
    return withRemoved(await entryResult(campaignId, userId, result.id), result.removed)
}

/** Atualiza dentro de uma transação do mestre já aberta; a revisão tem de ser a que ele viu. */
export async function updateEntryIn(viewer: JournalViewer, session: ClientSession, entryId: string, revision: number, input: JournalEntryInput) {
    const before = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!before) throw missing()
    if (before.revision !== revision) throw conflict()
    await checkReferences(viewer, input, before, session)
    const { content, removed } = await contentFrom(viewer, input, before, session)
    const visibility = visibilityOf(input)
    const updated = await JournalEntries.updateOne(
        { _id: entryId, revision },
        { $set: { kind: input.kind, draft: content, visibility, dirty: true, updatedBy: viewer.userId }, $inc: { revision: 1 } },
        { session },
    )
    if (!updated.modifiedCount) throw conflict()
    return { before, visibility, removed }
}

/** Auditoria e aviso da edição, depois do commit. */
export async function entryUpdated(viewer: JournalViewer, entryId: string, { before, visibility }: Awaited<ReturnType<typeof updateEntryIn>>) {
    const visibilityChanged = before.visibility.mode !== visibility.mode || before.visibility.memberIds.join() !== visibility.memberIds.join()
    await audit(viewer, entryId, "ATUALIZAR", "editar", { visibility: visibility.mode, recipients: visibility.memberIds.length })
    await notifyJournal(viewer.campaignId, viewer.ownerId, before.publication && visibilityChanged ? { kind: "visibility", before: before.visibility, after: visibility } : { kind: "owner" })
}

/** Atualiza o rascunho. A visibilidade vale na hora (inclusive para a versão já publicada). */
export async function updateEntry(campaignId: string, userId: string, entryId: string, revision: number, input: JournalEntryInput) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const { viewer, change } = await ownerTransaction(campaignId, userId, async (viewer, session) => ({ viewer, change: await updateEntryIn(viewer, session, entryId, revision, input) }))
    await entryUpdated(viewer, entryId, change)
    return withRemoved(await entryResult(campaignId, userId, entryId), change.removed)
}

/** Auditoria e aviso de uma mudança pontual; `published` = quem já lia a entrada também recebe. */
export async function entryChanged(viewer: JournalViewer, entryId: string, action: string, published: JournalEntryDoc["visibility"] | null) {
    await audit(viewer, entryId, "ATUALIZAR", action)
    await notifyJournal(viewer.campaignId, viewer.ownerId, published ? { kind: "visibility", before: published, after: published } : { kind: "owner" })
}

/**
 * Nome e retrato do vínculo copiados para a publicação: mudanças posteriores na preparação privada só chegam aos jogadores
 * numa nova publicação. O arquivo é uma cópia própria (o original é apagado quando o mestre troca o retrato).
 */
async function subjectSnapshot(campaignId: string, { subject, aliases }: JournalEntryContent): Promise<JournalEntryContent["subject"]> {
    if (!subject) return null
    const find = { _id: subject.id, campaignId, active: true }
    const row =
        subject.kind === "character"
            ? await Characters.findOne(find).select({ "sheet.name": 1, portraitKey: 1 }).lean()
            : await Npcs.findOne(find).select({ "statBlock.name": 1, portraitKey: 1 }).lean()
    if (!row) return null
    const source = ("sheet" in row ? row.sheet : "statBlock" in row ? row.statBlock : undefined) as { name?: string } | undefined
    // Nome do vínculo que é apelido secreto: publicar o vínculo (nome, retrato ou id) revelaria quem é.
    if (aliases?.some((alias) => alias.secret && mentions(source?.name ?? "", alias.name))) return null
    let portraitKey: string | null = null
    if (row.portraitKey) {
        portraitKey = `campaigns/${campaignId}/journal/${randomUUID()}`
        await copyFile(row.portraitKey, portraitKey)
    }
    return { kind: subject.kind, id: subject.id, name: source?.name || (subject.kind === "character" ? "Personagem" : "NPC"), portraitKey }
}

/** O que os jogadores podem receber do rascunho: sem blocos do mestre, detalhes não compartilhados e apelidos secretos. */
async function publicContent(campaignId: string, draft: JournalEntryContent, session: ClientSession | null = null): Promise<JournalEntryContent> {
    const aliases = (draft.aliases ?? []).filter((alias) => !alias.secret)
    const secrets = secretNames(draft)
    if (secrets.some((name) => mentions(draft.title, name))) throw invalid("O título contém um apelido secreto. Mude o título ou o apelido antes de publicar.")
    const hide = (text: string) => hideAliases(text, secrets)
    const visible = publicText(draft.body, secrets)
    const details = sharedDetails(draft.details)
    const body = maskLabels(visible, await targetSecrets(campaignId, visible, session))
    const base = {
        title: draft.title,
        body,
        attachments: publicAttachments(draft.attachments, draft.body, body),
        tags: draft.tags.filter((tag) => hide(tag) === tag),
        aliases,
        // Os detalhes são texto simples: um link colado ali não pode levar o destino.
        details: details && mapDetailTexts(details, (text) => withoutJournalLinks(publicText(text, secrets))),
        relations: draft.relations.map((relation) => ({ entryId: relation.entryId, label: hide(relation.label ?? "") })),
    }
    return {
        ...draft,
        ...base,
        ...bodyIndex(base),
        // De onde o mestre tirou a criatura ou o item pode ser spoiler: fica só no rascunho.
        catalog: undefined,
        timeline: draft.timeline ? { order: draft.timeline.order, label: hide(draft.timeline.label ?? "") } : null,
    }
}

const dropPortrait = async (doc: Pick<JournalEntryDoc, "publication">) => {
    if (doc.publication?.subject?.portraitKey) await cleanup(doc.publication.subject.portraitKey)
}

/** Uma imagem marcada como "Só mestre" não vai para os jogadores pelo diário (DND-136). */
async function requireSharedImages(campaignId: string, ids: string[]) {
    const image = ids.length ? await Assets.findOne({ campaignId, _id: { $in: ids }, exposure: "master" }).select({ name: 1 }).lean() : null
    if (image) throw new DomainError(409, `“${image.name}” está marcada como “Só mestre”. Tire a imagem da entrada ou libere-a na biblioteca antes de publicar.`, "MASTER_ONLY")
}

export async function publishEntry(campaignId: string, userId: string, entryId: string, revision: number, correction: string) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    // O storage fica fora da transação, que confere de novo o dono e a revisão (o vínculo faz parte do rascunho).
    await dbConnect()
    const owner = await loadViewer(campaignId, userId)
    if (!owner.owner) throw ownerOnly()
    requireActiveCampaign(owner.status)
    const current = await findVisibleEntry(owner, entryId)
    if (current.revision !== revision) throw conflict()
    // Recusa antes de copiar o retrato.
    await requireSharedImages(owner.campaignId, assetsOf(await publicContent(owner.campaignId, current.draft)))
    const subject = await subjectSnapshot(owner.campaignId, current.draft)
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        // A sequência vem do histórico: despublicar zera a publicação, mas não as versões.
        const last = await JournalVersions.findOne({ campaignId: viewer.campaignId, entryId }).sort({ version: -1 }).select({ version: 1 }).session(session).lean()
        const version = (last?.version ?? 0) + 1
        const publishedAt = new Date()
        const content = await publicContent(viewer.campaignId, doc.draft, session)
        await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { publication: { ...content, kind: doc.kind, subject, version, publishedAt, sealed: sealedOf(doc.draft) }, dirty: false, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        // A versão é do mestre e serve para restaurar: guarda o rascunho com os apelidos secretos, mas sem a origem no catálogo.
        const snapshot = { ...doc.draft, kind: doc.kind }
        delete snapshot.catalog
        await JournalVersions.create([{ campaignId: viewer.campaignId, entryId, version, snapshot, visibility: doc.visibility, correction, publishedBy: userId, publishedAt }], { session })
        return { viewer, doc, version }
    }).catch(async (error: unknown) => {
        if (subject?.portraitKey) await cleanup(subject.portraitKey)
        throw error
    })
    await dropPortrait(result.doc)
    await audit(result.viewer, entryId, "PUBLICAR", result.version > 1 ? "corrigir" : "publicar", { version: result.version, correction: Boolean(correction) })
    await notifyJournal(result.viewer.campaignId, result.viewer.ownerId, { kind: "visibility", before: result.doc.visibility, after: result.doc.visibility })
    return entryResult(campaignId, userId, entryId)
}

export async function unpublishEntry(campaignId: string, userId: string, entryId: string, revision: number) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { publication: null, dirty: true, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        return { viewer, doc }
    })
    await dropPortrait(result.doc)
    await audit(result.viewer, entryId, "ATUALIZAR", "despublicar")
    await notifyJournal(result.viewer.campaignId, result.viewer.ownerId, { kind: "visibility", before: result.doc.visibility, after: null })
    return entryResult(campaignId, userId, entryId)
}

export async function deleteEntry(campaignId: string, userId: string, entryId: string, revision: number) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { deletedAt: new Date(), updatedBy: userId }, $inc: { revision: 1 } }, { session })
        return { viewer, doc }
    })
    await dropPortrait(result.doc)
    await audit(result.viewer, entryId, "EXCLUIR", "excluir")
    await notifyJournal(result.viewer.campaignId, result.viewer.ownerId, result.doc.publication ? { kind: "visibility", before: result.doc.visibility, after: null } : { kind: "owner" })
    return null
}

export async function listVersions(viewer: JournalViewer, entryId: string): Promise<JournalVersionDto[]> {
    if (!viewer.owner) throw missing()
    await findVisibleEntry(viewer, entryId)
    const rows = await JournalVersions.find({ campaignId: viewer.campaignId, entryId }).sort({ version: -1 }).limit(100).lean()
    return rows.map((row) => ({ version: row.version, publishedAt: new Date(row.publishedAt).toISOString(), correction: row.correction ?? "", title: row.snapshot.title }))
}

/** Restaura uma versão publicada no rascunho (o publicado só muda ao publicar de novo). */
export async function restoreVersion(campaignId: string, userId: string, entryId: string, version: number, revision: number) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        const snapshot = await JournalVersions.findOne({ campaignId: viewer.campaignId, entryId, version }).session(session).lean()
        if (!snapshot) throw missing()
        const { kind = doc.kind, ...content } = snapshot.snapshot
        // A origem no catálogo não tem versões: fica a de hoje, se ainda combina com o tipo restaurado.
        const catalog = doc.draft.catalog && catalogKindOf(kind) === doc.draft.catalog.kind ? doc.draft.catalog : null
        const { refs, images } = bodyIndex(content)
        const draft: JournalEntryContent = { ...content, subject: content.subject ? subjectRef(content.subject) : null, catalog, details: detailsOf(kind, content.details), refs, images }
        if (draft.subject && !sameSubject(draft.subject, doc.draft.subject)) await claimSubject(viewer, draft.subject, entryId, session)
        await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { kind, draft, dirty: true, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        return viewer
    })
    await audit(result, entryId, "RESTAURAR", "restaurar", { version })
    await notifyJournal(result.campaignId, result.ownerId, { kind: "owner" })
    return entryResult(campaignId, userId, entryId)
}
