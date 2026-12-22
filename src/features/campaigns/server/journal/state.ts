import { recordAudit } from "@/lib/db"
import { JournalStates, type JournalStateDoc, type JournalStateFields } from "../../models/journal"
import type { JournalStateInput } from "../../journal/schema"
import type { JournalStateDto } from "../../journal/types"
import { conflict, ownerTransaction } from "./entries"
import { notifyJournal } from "./realtime"
import type { JournalViewer } from "./visibility"

/** Situação atual da campanha (DND-102): um rascunho do mestre e uma publicação visível ao grupo. */

const EMPTY: JournalStateFields = { scene: "", location: "", situation: "", pendingDecision: "" }
const fields = (value: Partial<JournalStateFields> | null | undefined): JournalStateFields => ({ scene: value?.scene ?? "", location: value?.location ?? "", situation: value?.situation ?? "", pendingDecision: value?.pendingDecision ?? "" })

export function stateDto(viewer: Pick<JournalViewer, "owner">, doc: JournalStateDoc | null): JournalStateDto {
    const published = doc?.publication ? fields(doc.publication) : EMPTY
    const dto: JournalStateDto = { ...published, publishedAt: doc?.publication?.publishedAt ? new Date(doc.publication.publishedAt).toISOString() : null }
    if (viewer.owner) dto.draft = { ...fields(doc?.draft), dirty: Boolean(doc?.dirty), revision: doc?.revision ?? 0 }
    return dto
}

export async function readState(viewer: JournalViewer) {
    return stateDto(viewer, await JournalStates.findOne({ campaignId: viewer.campaignId }).lean<JournalStateDoc>())
}

export async function saveStateDraft(campaignId: string, userId: string, revision: number, input: JournalStateInput) {
    const viewer = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalStates.findOne({ campaignId: viewer.campaignId }).session(session)
        if ((doc?.revision ?? 0) !== revision) throw conflict()
        if (!doc) await JournalStates.create([{ campaignId: viewer.campaignId, draft: input, publication: null, revision: 1, dirty: true, updatedBy: userId }], { session })
        else await JournalStates.updateOne({ _id: doc._id, revision }, { $set: { draft: input, dirty: true, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        return viewer
    })
    await recordAudit({ userId, entidade: "EstadoDiarioCampanha", entidadeId: viewer.campaignId, acao: "ATUALIZAR", depois: { action: "editar" } })
    await notifyJournal(viewer.campaignId, viewer.ownerId, { kind: "owner" })
    return readState(viewer)
}

export async function publishState(campaignId: string, userId: string, revision: number) {
    const viewer = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalStates.findOne({ campaignId: viewer.campaignId }).session(session).lean<JournalStateDoc>()
        if (!doc || doc.revision !== revision) throw conflict()
        await JournalStates.updateOne({ campaignId: viewer.campaignId, revision }, { $set: { publication: { ...fields(doc.draft), publishedAt: new Date() }, dirty: false, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        return viewer
    })
    await recordAudit({ userId, entidade: "EstadoDiarioCampanha", entidadeId: viewer.campaignId, acao: "PUBLICAR", depois: { action: "publicar" } })
    await notifyJournal(viewer.campaignId, viewer.ownerId, { kind: "visibility", before: null, after: { mode: "party", memberIds: [] } })
    return readState(viewer)
}
