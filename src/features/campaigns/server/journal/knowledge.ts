import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { mentions, nameKey } from "../../journal/aliases"
import { KNOWLEDGE_LIMITS, PARTY, widened, type EntryKnowledgeDto, type JournalKnowledgeDto, type KnowledgeAction, type KnowledgeInput } from "../../journal/knowledge"
import { MemberModel } from "../../models"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalKnowledge, type JournalKnowledgeDoc, type KnowledgeGrant, type KnowledgeHistory } from "../../models/knowledge"
import { missing } from "../access"
import { conflict, ownerOnly, ownerTransaction } from "./entries"
import { linkTargets } from "./dto"
import { entryKnowledge, grantOf, projectKnowledge, sinceIn } from "./knowledge-view"
import { withoutJournalLinks } from "./markdown"
import { closeIfNarrowed } from "./moments"
import { nextPublication, settleChanges, type EntryChange } from "./publication"
import { notifyJournal } from "./realtime"
import { campaignSessions } from "./sessions"
import { viewAs } from "./view-as"
import { loadViewer, publicOf, type JournalViewer } from "./visibility"

/**
 * Escritas do mestre sobre o que se sabe (DND-142): registrar, corrigir, retirar e excluir. "Quem vê" a entrada só muda quando ele aceita
 * liberá-la junto (`release`), pelo mesmo caminho de qualquer salvamento.
 */

const invalid = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
const requireId = (...ids: string[]) => {
    if (ids.some((id) => !mongoose.isObjectIdOrHexString(id))) throw missing()
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

type Fields = Pick<JournalKnowledgeDoc, "kind" | "text" | "identity" | "shown" | "believerId" | "truth" | "npcs" | "grants" | "search">

const searchOf = ({ text, identity }: Pick<Fields, "text" | "identity">) => foldAccents([identity?.alias ?? identity?.name ?? "", withoutJournalLinks(text)].join("\n"))

/** Confere as referências (outra campanha nunca passa) e monta o registro. O que já estava nele pode ter sido removido depois. */
async function fieldsFrom(viewer: JournalViewer, entry: Pick<JournalEntryDoc, "_id" | "draft">, input: KnowledgeInput, before: JournalKnowledgeDoc | null, session: ClientSession, preview = false): Promise<Fields> {
    const { campaignId } = viewer
    const { identity } = input
    let alias: string | undefined
    if (identity && "alias" in identity) {
        const kept = before?.identity?.alias
        alias = (entry.draft.aliases ?? []).find((item) => nameKey(item.name) === nameKey(identity.alias))?.name ?? (kept && nameKey(kept) === nameKey(identity.alias) ? kept : undefined)
        if (!alias) throw invalid("Este apelido não está mais na entrada.")
    }
    const other = identity && "entryId" in identity ? identity.entryId : undefined
    if (other === String(entry._id)) throw invalid("A identidade precisa ser outra entrada.")
    const known = new Set(before ? [before.believerId, before.identity?.entryId, ...before.npcs.map((npc) => npc.entryId), ...linkTargets(before.text).entries] : [])
    const added = [...new Set([input.believerId, other, ...input.npcs.map((npc) => npc.entryId), ...linkTargets(input.text).entries])].filter((id): id is string => Boolean(id) && !known.has(id))
    if (added.length && (await JournalEntries.countDocuments({ campaignId, deletedAt: null, _id: { $in: added } }).session(session)) !== added.length) throw invalid("Uma entrada citada não existe mais nesta campanha.")
    const name = identity && "entryId" in identity ? await approvedName(campaignId, identity, before, session, preview) : undefined

    const members = [...new Set(input.grants.flatMap((grant) => [...(grant.to === PARTY ? [] : [grant.to]), ...grant.by]))].filter((id) => !before?.grants.some((grant) => grant.by.includes(id) && !input.grants.some(({ to }) => to === id)))
    if (members.length && (await MemberModel.countDocuments({ campaignId, status: "joined", role: "player", _id: { $in: members } }).session(session)) !== members.length) throw invalid("Um destinatário não participa mais da campanha.")
    const cited = input.grants.flatMap((grant) => grant.session ?? [])
    const sessions = cited.length ? await campaignSessions(campaignId, session) : null
    const at = new Date()
    const grants = input.grants.map((grant): KnowledgeGrant => {
        const old = before?.grants.find(({ to }) => to === grant.to)
        const id = sessions?.of(grant.session)?.id ?? null
        if (grant.session && !id && old?.session !== grant.session) throw invalid("A sessão escolhida não existe mais.")
        return { to: grant.to, how: grant.how, session: id ?? grant.session, by: [...new Set(grant.by)], at: old ? new Date(old.at) : at, ...(old?.also?.length ? { also: old.also } : {}) }
    })
    const base = { kind: input.kind, text: input.text, identity: alias ? { alias } : other ? { entryId: other, name } : null, shown: input.shown, believerId: input.believerId, truth: input.truth, npcs: input.npcs }
    return { ...base, grants, search: searchOf(base) }
}

/** O nome que os destinatários leem: o que já valia ou o título de agora, se for o que o mestre viu. Nunca muda sem ele confirmar. */
async function approvedName(campaignId: string, { entryId, name }: { entryId: string; name?: string }, before: JournalKnowledgeDoc | null, session: ClientSession, preview: boolean): Promise<string | undefined> {
    const kept = before?.identity?.entryId === entryId ? before.identity.name : undefined
    const title = (await JournalEntries.findOne({ campaignId, _id: entryId, deletedAt: null }).select({ "draft.title": 1 }).session(session).lean())?.draft.title
    if (title === undefined || (kept !== undefined && (name ?? kept) === kept)) return kept
    if (name !== undefined && name !== title && !preview) throw invalid("O nome da entrada escolhida mudou. Escolha-a de novo para revelar o nome atual.")
    return name ?? title
}

async function loadEntry(viewer: JournalViewer, entryId: string, session: ClientSession): Promise<JournalEntryDoc> {
    const entry = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!entry) throw missing()
    return entry
}

/** Libera a entrada para quem recebe a informação, na mesma transação. Só soma leitores. */
async function releaseEntry(viewer: JournalViewer, entry: JournalEntryDoc, grants: readonly KnowledgeGrant[], revision: number, session: ClientSession): Promise<EntryChange | null> {
    if (entry.revision !== revision) throw conflict()
    const visibility = widened(entry.visibility, grants)
    if (visibility.mode === entry.visibility.mode && visibility.memberIds.length === entry.visibility.memberIds.length) return null
    const next = { kind: entry.kind, draft: entry.draft, visibility }
    const copy = await nextPublication(viewer.campaignId, entry, next, session)
    await closeIfNarrowed(viewer.campaignId, String(entry._id), entry, next, session)
    const updated = await JournalEntries.updateOne({ _id: entry._id, revision }, { $set: { visibility, publication: copy.publication, dirty: copy.dirty, updatedBy: viewer.userId }, $inc: { revision: 1 } }, { session })
    if (!updated.modifiedCount) throw conflict()
    return { id: String(entry._id), audience: copy.audience, dropped: copy.dropped }
}

const recipients = (grants: readonly { to: string }[]) => grants.map(({ to }) => to)
const historyOf = (viewer: JournalViewer, action: KnowledgeAction, operation: string, before: Pick<Fields, "text" | "grants"> | null, next: Pick<Fields, "text" | "grants">): KnowledgeHistory => {
    const [was, now] = [recipients(before?.grants ?? []), recipients(next.grants)]
    return {
        at: new Date(),
        by: viewer.userId,
        action,
        ...(before && before.text !== next.text ? { text: before.text } : {}),
        added: now.filter((to) => !was.includes(to)),
        removed: was.filter((to) => !now.includes(to)),
        operation,
    }
}

interface Settled {
    viewer: JournalViewer
    id: string
    acao: AcaoAuditoriaTipo
    action: KnowledgeAction | "delete"
    before: string[]
    after: string[]
    /** Quem continua com a informação passou a ler outra coisa. */
    corrected: boolean
    released: EntryChange | null
    entry: JournalEntryDoc
}

/** Auditoria (só ids e números: nem texto, nem título) e avisos, depois do commit. */
async function settle({ viewer, id, acao, action, before, after, corrected, released, entry }: Settled) {
    const { campaignId, ownerId, userId } = viewer
    await recordAudit({ userId, entidade: "InformacaoDiarioCampanha", entidadeId: id, acao, depois: { campaignId, entryId: String(entry._id), action, recipients: after.length, released: Boolean(released) } })
    if (released) await settleChanges(viewer, [released])
    const visibility = released?.audience.kind === "visibility" ? released.audience.after : publicOf(entry) ? entry.visibility : null
    // Quem não vê a entrada não recebeu nada: um aviso diria a ele que existe algo.
    await notifyJournal(campaignId, ownerId, { kind: "knowledge", readers: visibility, before, after, corrected })
}

export async function createKnowledge(campaignId: string, userId: string, entryId: string, operation: string, input: KnowledgeInput, release: number | null, clue: string | null = null): Promise<EntryKnowledgeDto> {
    requireId(entryId)
    const settled = await ownerTransaction(campaignId, userId, async (viewer, session): Promise<Settled | null> => {
        const repeated = await JournalKnowledge.findOne({ campaignId: viewer.campaignId, createdBy: userId, operation }).select({ entryId: 1 }).session(session).lean()
        if (repeated) {
            if (repeated.entryId !== entryId) throw conflict()
            return null
        }
        const entry = await loadEntry(viewer, entryId, session)
        if ((await JournalKnowledge.countDocuments({ campaignId: viewer.campaignId, entryId, deletedAt: null }).session(session)) >= KNOWLEDGE_LIMITS.perEntry) throw new DomainError(400, `Cada entrada guarda até ${KNOWLEDGE_LIMITS.perEntry} informações. Exclua alguma para registrar outra.`, "LIMIT")
        const fields = await fieldsFrom(viewer, entry, input, null, session)
        const released = release !== null && fields.grants.length ? await releaseEntry(viewer, entry, fields.grants, release, session) : null
        const [doc] = await JournalKnowledge.create([{ campaignId: viewer.campaignId, entryId, ...fields, history: [historyOf(viewer, "create", operation, null, fields)], revision: 1, createdBy: userId, updatedBy: userId, operation, ...(clue ? { clue } : {}) }], { session })
        return { viewer, id: String(doc!._id), acao: "CRIAR", action: "create", before: [], after: recipients(fields.grants), corrected: false, released, entry }
    })
    if (settled) await settle(settled)
    return entryKnowledge(await loadViewer(campaignId, userId), entryId)
}

/** Carrega, confere a revisão e grava. O pedido repetido (a última mudança já é esta operação) não grava de novo. */
async function change(
    campaignId: string,
    userId: string,
    { entryId, id, revision, operation }: Target,
    fn: (viewer: JournalViewer, doc: JournalKnowledgeDoc, entry: JournalEntryDoc, session: ClientSession) => Promise<{ set: Partial<JournalKnowledgeDoc>; history: KnowledgeHistory; corrected?: boolean; released?: EntryChange | null; action: Settled["action"]; acao: AcaoAuditoriaTipo } | null>,
): Promise<EntryKnowledgeDto> {
    requireId(entryId, id)
    const settled = await ownerTransaction(campaignId, userId, async (viewer, session): Promise<Settled | null> => {
        const doc = await JournalKnowledge.findOne({ campaignId: viewer.campaignId, _id: id, entryId }).session(session).lean<JournalKnowledgeDoc>()
        if (doc?.history.at(-1)?.operation === operation && doc.updatedBy === userId) return null
        if (!doc || doc.deletedAt) throw missing()
        if (doc.revision !== revision) throw conflict()
        const entry = await loadEntry(viewer, entryId, session)
        const result = await fn(viewer, doc, entry, session)
        if (!result) return null
        const updated = await JournalKnowledge.updateOne(
            { _id: id, revision },
            { $set: { ...result.set, updatedBy: userId }, $inc: { revision: 1 }, $push: { history: { $each: [result.history], $slice: -KNOWLEDGE_LIMITS.history } } },
            { session },
        )
        if (!updated.modifiedCount) throw conflict()
        return { viewer, id, acao: result.acao, action: result.action, before: recipients(doc.grants), after: recipients(result.set.grants ?? doc.grants), corrected: result.corrected ?? false, released: result.released ?? null, entry }
    })
    if (settled) await settle(settled)
    return entryKnowledge(await loadViewer(campaignId, userId), entryId)
}
export interface Target {
    entryId: string
    id: string
    revision: number
    operation: string
}

/** O que um jogador lê: mudou, quem já tinha a informação recarrega. */
const readKey = ({ kind, text, identity, shown, believerId }: Fields) => JSON.stringify([kind, text, identity?.alias ?? null, identity?.entryId ?? null, identity?.name ?? null, shown, believerId])

export const updateKnowledge = (campaignId: string, userId: string, target: Target, input: KnowledgeInput, release: number | null) =>
    change(campaignId, userId, target, async (viewer, doc, entry, session) => {
        const fields = await fieldsFrom(viewer, entry, input, doc, session)
        const released = release !== null && fields.grants.length ? await releaseEntry(viewer, entry, fields.grants, release, session) : null
        const corrected = readKey(doc) !== readKey(fields) || fields.grants.some((grant) => {
            const old = doc.grants.find(({ to }) => to === grant.to)
            return old && !same([old.how, old.session, old.by], [grant.how, grant.session, grant.by])
        })
        return { set: fields, history: historyOf(viewer, "edit", target.operation, doc, fields), corrected, released, action: "edit", acao: "ATUALIZAR" }
    })

/** A entrega que a pessoa lia (`read`), com as outras descobertas dela guardadas para o mestre. */
function keepBoth(grants: KnowledgeGrant[], read: KnowledgeGrant, to: string): KnowledgeGrant {
    const record = ({ how, session, by, at }: Omit<KnowledgeGrant, "to">) => ({ how, session, by, at })
    // Sem sessão, só a data diz quando foi.
    const key = ({ how, session, by, at }: Omit<KnowledgeGrant, "to">) => JSON.stringify([how, session ?? at, [...by].sort()])
    const kept = new Map(grants.flatMap((grant) => [grant, ...(grant.also ?? [])]).map((grant) => [key(grant), record(grant)]))
    kept.delete(key(read))
    return { ...record(read), to, ...(kept.size ? { also: [...kept.values()] } : {}) }
}

/** Retira de alguns ou de todos. O registro continua, só para o mestre. Do grupo todo, tirar uma pessoa deixa os outros jogadores de hoje, cada um com a entrega que já lia e o registro da outra. */
export const revokeKnowledge = (campaignId: string, userId: string, target: Target, from: "all" | string[]) =>
    change(campaignId, userId, target, async (viewer, doc, _entry, session) => {
        let left = from === "all" ? [] : doc.grants.filter(({ to }) => !from.includes(to))
        if (from !== "all" && left.some(({ to }) => to === PARTY)) {
            const players = (await MemberModel.find({ campaignId: viewer.campaignId, status: "joined", role: "player" }).select({ _id: 1 }).session(session).lean()).map((row) => String(row._id))
            const since = sinceIn(await campaignSessions(viewer.campaignId, session))
            left = players.filter((id) => !from.includes(id)).map((to) => keepBoth(doc.grants.filter((grant) => grant.to === PARTY || grant.to === to), grantOf(doc, { memberId: to, owner: false }, since)!, to))
        }
        if (same(recipients(left), recipients(doc.grants))) return null
        return { set: { grants: left }, history: historyOf(viewer, "revoke", target.operation, doc, { text: doc.text, grants: left }), action: "revoke", acao: "ATUALIZAR" }
    })

export const deleteKnowledge = (campaignId: string, userId: string, target: Target) =>
    change(campaignId, userId, target, async (viewer, doc) => ({ set: { grants: [], deletedAt: new Date() }, history: historyOf(viewer, "revoke", target.operation, doc, { text: doc.text, grants: [] }), action: "delete", acao: "EXCLUIR" }))

/** O que esta pessoa leria, sem gravar. `visible`: ela já vê a entrada. */
export async function previewKnowledge(viewer: JournalViewer, entryId: string, input: KnowledgeInput, memberId: string): Promise<{ visible: boolean; item: JournalKnowledgeDto | null; warnings: string[] }> {
    if (!viewer.owner) throw ownerOnly()
    requireId(entryId)
    const reader = await viewAs(viewer, memberId)
    const { entry, fields } = await mongoose.connection.transaction(async (session) => {
        const entry = await loadEntry(viewer, entryId, session)
        return { entry, fields: await fieldsFrom(viewer, entry, input, null, session, true) }
    })
    const now = new Date()
    const draft = { _id: new mongoose.Types.ObjectId(), campaignId: viewer.campaignId, entryId, ...fields, history: [], revision: 0, createdAt: now, updatedAt: now } as unknown as JournalKnowledgeDoc
    const [item] = (await projectKnowledge(reader, [draft], [undefined], true))[0]!.get(entryId) ?? []
    const secrets = (entry.draft.aliases ?? []).filter((alias) => alias.secret && alias.name !== fields.identity?.alias && mentions(input.text, alias.name))
    return {
        visible: Boolean(publicOf(entry)) && (entry.visibility.mode === "party" || entry.visibility.memberIds.includes(memberId)),
        item: item?.dto ?? null,
        // Só o mestre lê o aviso: o apelido sai como [oculto] para quem recebe.
        warnings: secrets.map((alias) => `“${alias.name}” é um apelido secreto e aparece como [oculto].`),
    }
}

/** Quem sai perde o que recebeu, na transação da saída; voltar por convite não devolve. Uma informação do grupo não é dele. */
export async function forgetMember(campaignId: string, memberId: string, by: string, session: ClientSession): Promise<void> {
    const history: KnowledgeHistory = { at: new Date(), by, action: "leave", added: [], removed: [memberId] }
    await JournalKnowledge.updateMany({ campaignId, "grants.to": memberId }, { $pull: { grants: { to: memberId } }, $inc: { revision: 1 }, $push: { history: { $each: [history], $slice: -KNOWLEDGE_LIMITS.history } } }, { session })
    await JournalKnowledge.updateMany({ campaignId, "grants.by": memberId }, { $pull: { "grants.$[].by": memberId } }, { session })
    await JournalKnowledge.updateMany({ campaignId, "grants.also.by": memberId }, { $pull: { "grants.$[grant].also.$[].by": memberId } }, { session, arrayFilters: [{ "grant.also": { $exists: true } }] })
}
