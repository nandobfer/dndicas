import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { MemberModel } from "../../models"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Shares } from "../../models/media"
import type { Recipients, RevealDto } from "../../journal/reveal"
import { missing } from "../access"
import { presentations } from "../media/realtime"
import { authorizedUsers } from "../table-realtime"
import { assetsOf, entryDtos } from "./dto"
import { conflict, entryChanged, findVisibleEntry, ownerTransaction } from "./entries"
import { closeIfNarrowed } from "./moments"
import { nextPublication, settleChanges } from "./publication"
import { isPending, publicOf, type JournalViewer } from "./visibility"

/**
 * Documentos no Escudo (DND-138). Revelar só soma leitores, e recolher só tira. Os dois regravam a cópia dos jogadores por
 * `nextPublication`, como qualquer salvamento: não há outro caminho para o texto chegar a eles.
 */

type Visibility = JournalEntryDoc["visibility"]
const requireDocument = (doc: JournalEntryDoc | null) => {
    if (!doc || doc.kind !== "document") throw new DomainError(404, "Este documento não está mais na campanha.", "NOT_FOUND")
    return doc
}
const load = async (viewer: JournalViewer, entryId: string, session: ClientSession) => requireDocument(await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>())
const requireId = (id: string) => {
    if (!mongoose.isObjectIdOrHexString(id)) throw missing()
}

async function players(campaignId: string, session: ClientSession | null = null): Promise<string[]> {
    return (await MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ _id: 1 }).session(session).lean()).map((row) => String(row._id))
}
/** Quem lê de fato: "Quem vê" libera, há texto publicado e a pessoa ainda pode entrar na campanha. */
async function readersOf(campaignId: string, doc: JournalEntryDoc): Promise<string[]> {
    if (!publicOf(doc)) return []
    const rows = await MemberModel.find({ campaignId, status: "joined", role: "player", userId: { $in: await authorizedUsers(campaignId) } }).select({ _id: 1 }).lean()
    return rows.map((row) => String(row._id)).filter((id) => doc.visibility.mode === "party" || doc.visibility.memberIds.includes(id))
}
const requirePlayers = (ids: readonly string[], known: readonly string[]) => {
    if (ids.some((id) => !known.includes(id))) throw new DomainError(400, "Um destinatário não participa mais da campanha.", "INVALID_REFERENCE")
}

export async function readReveal(viewer: JournalViewer, entryId: string): Promise<RevealDto> {
    if (!viewer.owner) throw missing()
    const doc = requireDocument(await findVisibleEntry(viewer, entryId))
    const visibility: Visibility = doc.visibility.mode === "master" ? { mode: "party", memberIds: [] } : doc.visibility
    // A mesma montagem da gravação, sem gravar: o que aparece aqui é o que eles vão receber.
    const built = await mongoose.connection
        .transaction((session) => nextPublication(viewer.campaignId, doc, { kind: doc.kind, draft: doc.draft, visibility }, session))
        .then(({ publication }) => ({ publication, blocked: null }), (error: unknown) => {
            if (error instanceof DomainError && error.status === 400) return { publication: null, blocked: error.message }
            throw error
        })
    const reader = { ...viewer, owner: false, memberId: visibility.mode === "members" ? (visibility.memberIds[0] ?? "") : "" }
    const [copy = null] = built.publication ? await entryDtos(reader, [{ ...doc, publication: built.publication, visibility }]) : []
    const shares = await Shares.find({ campaignId: viewer.campaignId, assetId: { $in: assetsOf(doc.draft) }, revokedAt: null }).select({ title: 1, revision: 1 }).lean()
    return {
        entryId,
        title: doc.draft.title,
        revision: doc.revision,
        visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] },
        readers: await readersOf(viewer.campaignId, doc),
        pending: isPending(doc),
        copy,
        blocked: built.blocked,
        shares: shares.map((row) => ({ id: String(row._id), name: row.title, revision: row.revision })),
    }
}

const sameReaders = (a: Visibility, b: Visibility) => a.mode === b.mode && a.memberIds.length === b.memberIds.length && a.memberIds.every((id) => b.memberIds.includes(id))

/** Troca quem lê. Sem nada para mudar (o pedido repetido), não grava nem avisa. */
async function setReaders(campaignId: string, userId: string, entryId: string, revision: number, action: "revelar" | "recolher", next: (now: Visibility, known: string[]) => Visibility) {
    requireId(entryId)
    const { viewer, change } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await load(viewer, entryId, session)
        const visibility = next(doc.visibility, await players(viewer.campaignId, session))
        if (sameReaders(doc.visibility, visibility) && !(action === "revelar" && isPending(doc))) return { viewer, change: null }
        if (doc.revision !== revision) throw conflict()
        const shown = { kind: doc.kind, draft: doc.draft, visibility }
        // Recolher não libera o texto que ainda esperava: quem continua lendo fica com o que já tinha.
        const hold = action === "recolher" && isPending(doc) && visibility.mode !== "master"
        const copy = hold ? { publication: doc.publication, dirty: true, audience: { kind: "visibility" as const, before: doc.visibility, after: visibility }, dropped: null } : await nextPublication(viewer.campaignId, doc, shown, session)
        await closeIfNarrowed(viewer.campaignId, entryId, doc, shown, session)
        const updated = await JournalEntries.updateOne({ _id: entryId, revision }, { $set: { visibility, publication: copy.publication, dirty: copy.dirty, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        if (!updated.modifiedCount) throw conflict()
        return { viewer, change: { id: entryId, audience: copy.audience, dropped: copy.dropped } }
    })
    if (change) {
        await settleChanges(viewer, [change])
        await entryChanged(viewer, entryId, action, { kind: "owner" })
    }
    return viewer
}

export async function reveal(campaignId: string, userId: string, entryId: string, revision: number, to: Recipients, present: boolean) {
    const viewer = await setReaders(campaignId, userId, entryId, revision, "revelar", (now, known) => {
        if (to === "all" || now.mode === "party") return { mode: "party", memberIds: [] }
        requirePlayers(to, known)
        return { mode: "members", memberIds: [...new Set([...(now.mode === "members" ? now.memberIds : []), ...to])] }
    })
    if (present) await presentDocument(viewer, entryId, to)
}

export const withdraw = (campaignId: string, userId: string, entryId: string, revision: number, from: Recipients) =>
    setReaders(campaignId, userId, entryId, revision, "recolher", (now, known) => {
        if (from === "all" || now.mode === "master") return { mode: "master", memberIds: [] }
        const left = (now.mode === "party" ? known : now.memberIds).filter((id) => !from.includes(id))
        return left.length ? { mode: "members", memberIds: left } : { mode: "master", memberIds: [] }
    })

/** Abre na tela de quem está na mesa. O aviso leva só identificadores, e a sala confere cada pessoa antes de entregá-lo. */
export async function presentDocument(viewer: JournalViewer, entryId: string, to: Recipients) {
    if (!viewer.owner) throw missing()
    const doc = requireDocument(await findVisibleEntry(viewer, entryId))
    if (doc.visibility.mode === "master") throw new DomainError(409, "Revele o documento antes de abri-lo na tela dos jogadores.", "NOT_REVEALED")
    const message = { type: "document-present" as const, entryId, presentationId: randomUUID() }
    for (const send of presentations) {
        try {
            send(viewer.campaignId, message, to === "all" ? undefined : to)
        } catch {
            logger.warn({ entryId }, "Documento revelado, mas não foi possível avisar a sala")
        }
    }
}
