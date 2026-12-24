import type { ClientSession } from "mongoose"
import { recordAudit } from "@/lib/db"
import { JournalStates, type JournalStateDoc, type JournalStateFields } from "../../models/journal"
import type { JournalStateInput } from "../../journal/schema"
import type { JournalStateDto } from "../../journal/types"
import { projectTexts } from "./dto"
import { conflict, ownerTransaction } from "./entries"
import { notifyJournal } from "./realtime"
import type { JournalViewer } from "./visibility"

/** Situação atual da campanha (DND-102): um rascunho do mestre e uma publicação visível ao grupo. */

const EMPTY: JournalStateFields = { scene: "", location: "", situation: "", pendingDecision: "" }
const fields = (value: Partial<JournalStateFields> | null | undefined): JournalStateFields => ({ scene: value?.scene ?? "", location: value?.location ?? "", situation: value?.situation ?? "", pendingDecision: value?.pendingDecision ?? "" })

const KEYS = ["scene", "location", "situation", "pendingDecision"] as const

/** Os textos aceitam menções: o leitor recebe só os links do que ele vê, com os dados dos badges (DND-125). */
export async function stateDto(viewer: JournalViewer, doc: JournalStateDoc | null): Promise<JournalStateDto> {
    const published = doc?.publication ? fields(doc.publication) : EMPTY
    const { items } = await projectTexts(viewer, KEYS.map((key) => published[key]), [], true)
    // O mestre edita o rascunho: os badges do que só está nele também vão, com o texto como ele escreveu.
    const draft = viewer.owner && doc?.draft ? (await projectTexts(viewer, KEYS.map((key) => fields(doc.draft)[key]))).items : []
    const mentions = new Map([...items, ...draft].flatMap((item) => item.mentions).map((mention) => [mention.id, mention]))
    const catalogImages = Object.assign({}, ...[...items, ...draft].map((item) => item.catalogImages)) as Record<string, string>
    const texts = Object.fromEntries(KEYS.map((key, index) => [key, items[index]!.text])) as unknown as JournalStateFields
    const dto: JournalStateDto = { ...texts, mentions: [...mentions.values()], ...(Object.keys(catalogImages).length ? { catalogImages } : {}), publishedAt: doc?.publication?.publishedAt ? new Date(doc.publication.publishedAt).toISOString() : null }
    if (viewer.owner) dto.draft = { ...fields(doc?.draft), dirty: Boolean(doc?.dirty), revision: doc?.revision ?? 0 }
    return dto
}

export async function readState(viewer: JournalViewer) {
    return stateDto(viewer, await JournalStates.findOne({ campaignId: viewer.campaignId }).lean<JournalStateDoc>())
}

export const stateRevision = async (campaignId: string, session: ClientSession) => (await JournalStates.findOne({ campaignId }).select({ revision: 1 }).session(session).lean<Pick<JournalStateDoc, "revision">>())?.revision ?? 0
type FieldValue = { draft: string; published: string | null }
/** Muda um campo no rascunho e no que o grupo lê, dentro de uma transação já aberta (DND-132). O rascunho dos demais não é publicado junto. */
export async function setStateField(viewer: Pick<JournalViewer, "campaignId" | "userId">, session: ClientSession, field: keyof JournalStateFields, next: (now: FieldValue) => { draft: string; published: string }): Promise<FieldValue> {
    const { campaignId, userId } = viewer
    const doc = await JournalStates.findOne({ campaignId }).session(session).lean<JournalStateDoc>()
    const now: FieldValue = { draft: fields(doc?.draft)[field], published: doc?.publication ? fields(doc.publication)[field] : null }
    const value = next(now)
    const draft = { ...fields(doc?.draft), [field]: value.draft }
    const publication = { ...fields(doc?.publication), [field]: value.published }
    const change = { draft, publication: { ...publication, publishedAt: new Date() }, dirty: KEYS.some((key) => draft[key] !== publication[key]), updatedBy: userId }
    if (!doc) await JournalStates.create([{ campaignId, ...change, revision: 1 }], { session })
    else await JournalStates.updateOne({ campaignId, revision: doc.revision }, { $set: change, $inc: { revision: 1 } }, { session })
    return now
}
/** Muda só o rascunho do mestre (DND-145): o grupo continua lendo a situação que já lia. Devolve o que havia antes. */
export async function setStateDraft(viewer: Pick<JournalViewer, "campaignId" | "userId">, session: ClientSession, next: (now: JournalStateFields) => Partial<JournalStateFields>): Promise<JournalStateFields> {
    const { campaignId, userId } = viewer
    const doc = await JournalStates.findOne({ campaignId }).session(session).lean<JournalStateDoc>()
    const now = fields(doc?.draft)
    const draft = { ...now, ...next(now) }
    const published = fields(doc?.publication)
    const change = { draft, dirty: KEYS.some((key) => draft[key] !== published[key]), updatedBy: userId }
    if (!doc) await JournalStates.create([{ campaignId, ...change, publication: null, revision: 1 }], { session })
    else await JournalStates.updateOne({ campaignId, revision: doc.revision }, { $set: change, $inc: { revision: 1 } }, { session })
    return now
}
export async function stateDrafted(viewer: JournalViewer) {
    await recordAudit({ userId: viewer.userId, entidade: "EstadoDiarioCampanha", entidadeId: viewer.campaignId, acao: "ATUALIZAR", depois: { action: "editar" } })
    await notifyJournal(viewer.campaignId, viewer.ownerId, { kind: "owner" })
}

/** Auditoria e aviso, depois do commit. */
export async function stateChanged(viewer: JournalViewer) {
    await recordAudit({ userId: viewer.userId, entidade: "EstadoDiarioCampanha", entidadeId: viewer.campaignId, acao: "PUBLICAR", depois: { action: "publicar" } })
    await notifyJournal(viewer.campaignId, viewer.ownerId, { kind: "visibility", before: null, after: { mode: "party", memberIds: [] } })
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
    await stateChanged(viewer)
    return readState(viewer)
}
