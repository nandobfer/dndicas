import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect, recordAudit } from "@/lib/db"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"
import { CampaignModel, MemberModel } from "../../models"
import { Maps } from "../../models/maps"
import { Assets } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { plays } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { JournalEntries, JournalVersions, type JournalEntryContent, type JournalEntryDoc } from "../../models/journal"
import { detailsOf, detailEntries } from "../../journal/details"
import { relationKey } from "../../journal/relations"
import { sourceSession } from "../../journal/sources"
import { catalogKindOf, JOURNAL_LIMITS, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import type { JournalEntryInput } from "../../journal/schema"
import type { JournalEntryDraftDto, JournalEntryPage, JournalVersionDto } from "../../journal/types"
import { missing, requireActiveCampaign } from "../access"
import { cleanup } from "../covers"
import { entryFactChanged } from "../facts-changed"
import { catalogNames } from "./catalog"
import { bodyIndex, entryDraftDto, entryDtos } from "./dto"
import { normalizeBody } from "./mentions"
import { closeIfNarrowed } from "./moments"
import { contentKey, nextPublication, settleChanges, syncPortrait, type PublicCopy } from "./publication"
import { notifyJournal, publishes, type JournalAudience } from "./realtime"
import { subjectIds, subjectKey, subjectRef } from "./subjects"
import { journalVisibilityFilter, kindField, loadViewer, publicOf, recentSort, recordingFilter, type JournalViewer } from "./visibility"
import { measureCampaign } from "../telemetry"

/** Entradas do diário (DND-102): criação, edição, versões, restauração e exclusão lógica. Salvar já vale (DND-153). */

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

/** Texto do mestre com as referências conferidas; `removed` são os nomes que viraram texto. */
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
 * Confere que as referências do texto existem nesta campanha (outra campanha nunca passa). Relação, vínculo e origem que
 * já estavam nele podem ter sido removidos depois: não impedem salvar outra alteração.
 */
async function checkReferences(viewer: JournalViewer, input: JournalEntryInput, before: JournalEntryDoc | null, session: ClientSession) {
    const selfId = before ? String(before._id) : null
    const relations = [...new Set(input.relations.map((relation) => relation.entryId))].filter((id) => id !== selfId)
    if (new Set(input.relations.map(relationKey)).size !== input.relations.length) throw invalid("Há relações repetidas.")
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
    // O começo e o fim de uma relação citam sessões, como as origens.
    const citedIn = (content: Pick<JournalEntryContent, "sources" | "relations"> | undefined) => [...(content?.sources ?? []), ...(content?.relations ?? []).flatMap(({ since, until }) => [since, until].flatMap((source) => source ?? []))]
    const heard = new Set(citedIn(before?.draft).map(sourceSession))
    const sources = citedIn(input)
    const recordings = [...new Set(sources.flatMap((source) => (source.kind === "recording" && !heard.has(source.recordingId) ? [source.recordingId] : [])))]
    if (recordings.length && (await sessions().countDocuments({ ...recordingFilter(viewer), _id: { $in: recordings } }, { session })) !== recordings.length) throw invalid("Uma sessão gravada citada não está disponível.")
    const played = [...new Set(sources.flatMap((source) => (source.kind === "play" && !heard.has(source.playId) ? [source.playId] : [])))]
    if (played.length && (await plays().countDocuments({ campaignId: viewer.campaignId, _id: { $in: played } }, { session })) !== played.length) throw invalid("Uma sessão citada não existe mais.")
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

/** Entrada atualizada, como o editor a lê: toda ação do mestre a devolve. */
export const entryResult = async (campaignId: string, userId: string, entryId: string): Promise<JournalEntryDraftDto> => getEntryDraft(await loadViewer(campaignId, userId), entryId)
const withRemoved = (dto: JournalEntryDraftDto, removed: string[]) => (removed.length ? { ...dto, removedLinks: removed } : dto)

/** Cria dentro de uma transação do mestre já aberta. A mesma operação devolve a entrada já criada. `entryId` é a identidade reservada antes (DND-128). */
export async function createEntryIn(viewer: JournalViewer, session: ClientSession, operation: string, input: JournalEntryInput, entryId?: string) {
    const { campaignId, userId } = viewer
    const existing = await JournalEntries.findOne({ campaignId, createdBy: userId, operation }).session(session).lean<JournalEntryDoc>()
    if (existing) return { id: String(existing._id), created: false, published: false, removed: [] }
    await checkReferences(viewer, input, null, session)
    const { content, removed } = await contentFrom(viewer, input, null, session)
    const visibility = visibilityOf(input)
    const { publication } = await nextPublication(campaignId, null, { kind: input.kind, draft: content, visibility }, session)
    const [doc] = await JournalEntries.create(
        [{ ...(entryId ? { _id: entryId } : {}), campaignId, kind: input.kind, draft: content, publication, visibility, happened: input.happened ?? false, revision: 1, dirty: false, createdBy: userId, updatedBy: userId, operation, deletedAt: null }],
        { session },
    )
    return { id: String(doc!._id), created: true, published: !!publication, removed }
}

/** Retrato, auditoria e aviso da criação, depois do commit. `measured`: a publicação já foi contada. */
export async function entryCreated(viewer: JournalViewer, entryId: string, measured = false) {
    await syncPortrait(viewer.campaignId, entryId)
    const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).select({ visibility: 1, "publication.version": 1 }).lean<Pick<JournalEntryDoc, "visibility" | "publication">>()
    await audit(viewer, entryId, "CRIAR", "criar", { visibility: doc?.visibility.mode, recipients: doc?.visibility.memberIds.length })
    await notifyJournal(viewer.campaignId, viewer.ownerId, doc && publicOf(doc) ? { kind: "visibility", before: null, after: doc.visibility } : { kind: "owner" }, measured)
}

/** A recusa vale para o que foi pedido; o sucesso, para o que os jogadores passaram a ler. */
const signalOf = (published: boolean) => (published ? "journal.publish" : "journal.save")

export async function createEntry(campaignId: string, userId: string, operation: string, input: JournalEntryInput) {
    const commit = () => ownerTransaction(campaignId, userId, async (viewer, session) => ({ viewer, ...(await createEntryIn(viewer, session, operation, input)) }))
    const result = await measureCampaign(signalOf(input.visibility.mode !== "master"), commit, { skip: (value) => !value.created, as: (value) => signalOf(value.published) })
    if (result.created) {
        await entryCreated(result.viewer, result.id, true)
        if (input.happened) await entryFactChanged(campaignId, result.viewer.ownerId, result.id)
    }
    return withRemoved(await entryResult(campaignId, userId, result.id), result.removed)
}

/** Guarda o texto que vai ser trocado, se ele ainda não for a última versão. A mais antiga sai quando passa do limite. */
async function keepVersion(viewer: JournalViewer, before: JournalEntryDoc, next: Pick<JournalEntryDoc, "kind" | "draft">, session: ClientSession, byReview = false) {
    const key = (kind: JournalEntryKind, content: JournalEntryContent) => contentKey(kind, content, content.subject && subjectKey(content.subject))
    const current = key(before.kind, before.draft)
    if (current === key(next.kind, next.draft)) return
    const filter = { campaignId: viewer.campaignId, entryId: String(before._id) }
    const last = await JournalVersions.findOne(filter).sort({ version: -1 }).session(session).lean()
    if (last && current === key(last.snapshot.kind ?? before.kind, last.snapshot)) return
    const version = (last?.version ?? 0) + 1
    // A versão é do mestre e serve para restaurar: guarda os apelidos secretos, mas não a origem no catálogo.
    const snapshot = { ...before.draft, kind: before.kind }
    delete snapshot.catalog
    await JournalVersions.create([{ ...filter, version, snapshot, visibility: before.visibility, correction: "", publishedBy: before.updatedBy, publishedAt: before.updatedAt, ...(byReview ? { byReview } : {}) }], { session })
    await JournalVersions.deleteMany({ ...filter, version: { $lte: version - JOURNAL_LIMITS.versions } }, { session })
}

export interface UpdateOptions {
    /**
     * O mestre aprovou uma proposta sem abrir a entrada: vale na hora, sem liberar o que já estava pendente nem mudar o retrato. É a
     * mesma proposta montada sobre `readersInput`, com o compartilhamento que já vale para os jogadores.
     */
    review?: JournalEntryInput
    /** `false` na segunda passada de uma ficha recém-criada: o texto vazio não vira versão. */
    history?: boolean
    /** Quem grava é um item da revisão da sessão: a versão guardada registra isso. */
    byReview?: boolean
}

/** Atualiza dentro de uma transação do mestre já aberta; a revisão tem de ser a que ele viu. */
export async function updateEntryIn(viewer: JournalViewer, session: ClientSession, entryId: string, revision: number, input: JournalEntryInput, { review, history = true, byReview }: UpdateOptions = {}) {
    const before = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!before) throw missing()
    if (before.revision !== revision) throw conflict()
    await checkReferences(viewer, input, before, session)
    const { content, removed } = await contentFrom(viewer, input, before, session)
    const visibility = visibilityOf(input)
    const next = { kind: input.kind, draft: content, visibility }
    // O texto só difere do gravado quando uma motivação longa ainda não pode ficar aberta para os jogadores.
    const approved = review ? { ...content, body: review.body === input.body ? content.body : (await contentFrom(viewer, review, before, session)).content.body, details: detailsOf(review.kind, review.details) } : null
    const { publication, dirty, audience, dropped } = await nextPublication(viewer.campaignId, before, next, session, { review: approved })
    if (history) await keepVersion(viewer, before, next, session, byReview)
    await closeIfNarrowed(viewer.campaignId, entryId, before, next, session)
    const updated = await JournalEntries.updateOne(
        { _id: entryId, revision },
        { $set: { ...next, publication, dirty, happened: input.happened ?? before.happened ?? false, updatedBy: viewer.userId }, $inc: { revision: 1 } },
        { session },
    )
    if (!updated.modifiedCount) throw conflict()
    return { visibility, audience, dropped, removed, remarked: input.happened !== undefined && input.happened !== (before.happened ?? false) }
}

/** Retrato, auditoria e aviso da edição, depois do commit. */
export async function entryUpdated(viewer: JournalViewer, entryId: string, { visibility, audience, dropped }: Awaited<ReturnType<typeof updateEntryIn>>, action = "editar", ids: Record<string, string> = {}, measured = false) {
    await audit(viewer, entryId, "ATUALIZAR", action, { visibility: visibility.mode, recipients: visibility.memberIds.length, ...ids })
    await settleChanges(viewer, [{ id: entryId, audience, dropped }], measured)
}

/** Salva a entrada: o texto e quem vê valem na hora. */
export async function updateEntry(campaignId: string, userId: string, entryId: string, revision: number, input: JournalEntryInput) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const commit = () => ownerTransaction(campaignId, userId, async (viewer, session) => ({ viewer, change: await updateEntryIn(viewer, session, entryId, revision, input) }))
    const { viewer, change } = await measureCampaign(signalOf(input.visibility.mode !== "master"), commit, { as: ({ change }) => signalOf(publishes(change.audience)) })
    await entryUpdated(viewer, entryId, change, undefined, undefined, true)
    if (change.remarked) await entryFactChanged(campaignId, viewer.ownerId, entryId)
    return withRemoved(await entryResult(campaignId, userId, entryId), change.removed)
}

/** Auditoria e aviso de uma mudança pontual. */
export async function entryChanged(viewer: JournalViewer, entryId: string, action: string, audience: JournalAudience) {
    await audit(viewer, entryId, "ATUALIZAR", action)
    await notifyJournal(viewer.campaignId, viewer.ownerId, audience)
}

/** Marca ou desmarca "Já aconteceu na história", sem mexer no texto nem em quem vê. */
export async function setHappened(campaignId: string, userId: string, entryId: string, revision: number, happened: boolean) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const viewer = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        const updated = await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { happened, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        if (!updated.modifiedCount) throw conflict()
        return viewer
    })
    await entryChanged(viewer, entryId, happened ? "aconteceu" : "nao-aconteceu", { kind: "owner" })
    await entryFactChanged(campaignId, viewer.ownerId, entryId)
    return entryResult(campaignId, userId, entryId)
}

/** Exclui dentro de uma transação do mestre já aberta. */
export async function deleteEntryIn(viewer: JournalViewer, session: ClientSession, entryId: string, revision: number) {
    const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!doc) throw missing()
    if (doc.revision !== revision) throw conflict()
    await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { deletedAt: new Date(), updatedBy: viewer.userId }, $inc: { revision: 1 } }, { session })
    return doc
}

/** Retrato, auditoria e aviso da exclusão, depois do commit. */
export async function entryDeleted(viewer: JournalViewer, doc: JournalEntryDoc) {
    if (doc.publication?.subject?.portraitKey) await cleanup(doc.publication.subject.portraitKey)
    await audit(viewer, String(doc._id), "EXCLUIR", "excluir")
    await notifyJournal(viewer.campaignId, viewer.ownerId, publicOf(doc) ? { kind: "visibility", before: doc.visibility, after: null } : { kind: "owner" })
}

export async function deleteEntry(campaignId: string, userId: string, entryId: string, revision: number) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const { viewer, doc } = await ownerTransaction(campaignId, userId, async (viewer, session) => ({ viewer, doc: await deleteEntryIn(viewer, session, entryId, revision) }))
    await entryDeleted(viewer, doc)
    await entryFactChanged(campaignId, viewer.ownerId, entryId)
    return null
}

export async function listVersions(viewer: JournalViewer, entryId: string): Promise<JournalVersionDto[]> {
    if (!viewer.owner) throw missing()
    await findVisibleEntry(viewer, entryId)
    const rows = await JournalVersions.find({ campaignId: viewer.campaignId, entryId }).sort({ version: -1 }).limit(100).lean()
    return rows.map((row) => ({ version: row.version, savedAt: new Date(row.publishedAt).toISOString(), correction: row.correction ?? "", title: row.snapshot.title }))
}

/** Volta a entrada a uma versão guardada. Vale na hora para quem a vê, como qualquer salvamento. */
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
        // A relação que hoje é só do mestre não volta a aparecer com o texto antigo.
        const secret = new Set(doc.draft.relations.flatMap((relation) => (relation.hidden ? [relationKey(relation)] : [])))
        content.relations = content.relations.map((relation) => (secret.has(relationKey(relation)) ? { ...relation, hidden: true as const } : relation))
        const { refs, images } = bodyIndex(content)
        const draft: JournalEntryContent = { ...content, subject: content.subject ? subjectRef(content.subject) : null, catalog, details: detailsOf(kind, content.details), refs, images }
        if (draft.subject && !sameSubject(draft.subject, doc.draft.subject)) await claimSubject(viewer, draft.subject, entryId, session)
        const next = { kind, draft, visibility: doc.visibility }
        const copy: PublicCopy = await nextPublication(viewer.campaignId, doc, next, session)
        await keepVersion(viewer, doc, next, session)
        await closeIfNarrowed(viewer.campaignId, entryId, doc, next, session)
        const updated = await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { kind, draft, publication: copy.publication, dirty: copy.dirty, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        if (!updated.modifiedCount) throw conflict()
        return { viewer, copy }
    })
    await audit(result.viewer, entryId, "RESTAURAR", "restaurar", { version })
    await settleChanges(result.viewer, [{ id: entryId, ...result.copy }])
    return entryResult(campaignId, userId, entryId)
}
