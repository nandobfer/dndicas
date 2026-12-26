import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { StoryChoice } from "../../conclusion/constants"
import type { ConclusionEditInput, ConclusionSubject, ConclusionWriteInput } from "../../conclusion/schema"
import { slotOf } from "../../conclusion/rules"
import { conclusionItems, conclusions, type ConclusionDoc, type ConclusionItemDoc } from "../../models/conclusion"
import { JournalEntries } from "../../models/journal"
import { Characters } from "../../models/preparation"
import { requirePlayable } from "../adventures/playable"
import { setPlanning } from "../campaigns"
import { missing, requireCampaignOwner } from "../access"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countSuggestions, runsCancelled } from "../preparation-telemetry"
import { changed } from "../realtime"
import { countFormat, countStoryChoice } from "../telemetry"
import { auditConclusion, notifyConclusion } from "./realtime"

/** Escolhas e textos do mestre (DND-173). Nada daqui arquiva, publica, para a gravação ou chama a IA. */
export const conclusionConflict = () => new DomainError(409, "Isto mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")
const taken = () => new DomainError(409, "Já existe um texto deste no final. Abra o que existe para mudar.", "CONCLUSION_TAKEN")

export const freshConclusion = (campaignId: string, ownerId: string, now: number): ConclusionDoc => ({
    _id: campaignId, instance: instance(), ownerId, status: "ongoing", choice: null, decidedAt: null, revision: 0, writes: 0,
    state: "idle", generation: 0, round: 0, left: 0, progress: { stage: "read", done: 0, total: 1 }, attempts: 0, next: now, startedAt: now, updatedAt: now,
})

/** Interrompe as sugestões em andamento. O que já foi lido continua pago e guardado; o que estava no caminho não é gravado. */
const STOPPED = { state: "idle" as const }

/**
 * Continuar, concluir ou virar campanha. Repetir o pedido devolve a mesma decisão. Só `campaign` mexe na campanha, e só no formato: na mesma
 * transação, para que ela nunca vire campanha sem a escolha registrada.
 */
export async function chooseStory(master: Master, choice: StoryChoice, revision: number, operation: string): Promise<{ repeated: boolean }> {
    const { campaignId, userId } = master
    requirePlayable(master)
    const done = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const now = Date.now()
        await conclusions().updateOne({ _id: campaignId }, { $setOnInsert: freshConclusion(campaignId, viewer.ownerId, now) }, { upsert: true, session })
        const doc = (await conclusions().findOne({ _id: campaignId }, { session }))!
        if (doc.chosen === operation) return { repeated: true, stopped: false }
        if (doc.revision !== revision) throw conclusionConflict()
        if (choice === "campaign") {
            const campaign = await requireCampaignOwner(campaignId, userId, session)
            if (!setPlanning(campaign, { format: "campaign" }).moved) throw new DomainError(409, "Esta já é uma campanha. Atualize a página.", "NOT_ONE_SHOT")
            await campaign.save({ session })
        }
        const stopped = choice !== "conclude" && doc.state === "running"
        const saved = await conclusions().updateOne(
            { _id: campaignId, revision },
            {
                $set: { ownerId: viewer.ownerId, status: choice === "conclude" ? "concluded" : "ongoing", choice, decidedAt: now, chosen: operation, updatedAt: now, ...(stopped ? STOPPED : {}) },
                $inc: { revision: 1, ...(stopped ? { generation: 1 } : {}) },
                ...(stopped ? { $unset: { claim: 1, until: 1 } } : {}),
            },
            { session },
        )
        if (!saved.matchedCount) throw conclusionConflict()
        return { repeated: false, stopped }
    })
    if (done.repeated) return { repeated: true }
    countStoryChoice(choice)
    if (done.stopped) runsCancelled("story.propose")
    await auditConclusion(userId, campaignId, { action: "escolher", choice })
    if (choice === "campaign") {
        countFormat("campaign", "changed")
        // A sala não usa o formato: a mesa e a gravação seguem abertas.
        await changed(campaignId, userId, "ATUALIZAR", { format: "campaign" }, "changed", undefined, false)
    }
    await notifyConclusion(campaignId, userId)
    return { repeated: false }
}

/** Escrever o final é de uma história concluída. Quem mexe nos textos disputa o mesmo registro. */
export async function touchConclusion(campaignId: string, session: ClientSession): Promise<ConclusionDoc> {
    const doc = await conclusions().findOneAndUpdate({ _id: campaignId, status: "concluded" }, { $inc: { writes: 1 }, $set: { updatedAt: Date.now() } }, { session, returnDocument: "after" })
    if (!doc) throw new DomainError(409, "A história está em andamento. Conclua a história para escrever o final.", "STORY_ONGOING")
    return doc
}
export async function loadItem(campaignId: string, id: string, revision: number, session: ClientSession): Promise<ConclusionItemDoc> {
    const item = await conclusionItems().findOne({ _id: id, campaignId }, { session })
    if (!item) throw missing()
    if (item.revision !== revision) throw conclusionConflict()
    return item
}
/** Publicado, e a entrada foi excluída no Diário: o texto volta a ser um rascunho do mestre. */
export async function isWithdrawn(item: Pick<ConclusionItemDoc, "campaignId" | "status" | "entryId">, session: ClientSession): Promise<boolean> {
    return item.status === "published" && !(await JournalEntries.exists({ campaignId: item.campaignId, _id: item.entryId, deletedAt: null }).session(session))
}
async function requireFree(campaignId: string, row: Pick<ConclusionItemDoc, "section" | "subject">, session: ClientSession, self?: string) {
    const slot = slotOf(row)
    if (!slot) return
    const rows = await conclusionItems().find({ campaignId, section: row.section, status: { $ne: "discarded" }, ...(self ? { _id: { $ne: self } } : {}) }, { session, projection: { section: 1, subject: 1 } }).toArray()
    if (rows.some((other) => slotOf(other) === slot)) throw taken()
}
async function requireSubject({ campaignId }: Pick<JournalViewer, "campaignId">, subject: ConclusionSubject | null, session: ClientSession) {
    if (!subject) return
    const found = subject.kind === "character" ? await Characters.exists({ _id: subject.id, campaignId, active: true }).session(session) : await JournalEntries.exists({ _id: subject.id, campaignId, deletedAt: null, kind: "npc" }).session(session)
    if (!found) throw new DomainError(400, subject.kind === "character" ? "Este personagem não está mais na campanha." : "Este NPC não está mais no Diário.", "INVALID_REFERENCE")
}

export async function writeItem(master: Master, input: ConclusionWriteInput, operation: string) {
    const { campaignId, userId } = master
    const id = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        await touchConclusion(campaignId, session)
        if (await conclusionItems().findOne({ campaignId, operation }, { session, projection: { _id: 1 } })) return null
        await requireSubject(viewer, input.subject, session)
        await requireFree(campaignId, input, session)
        const [last] = await conclusionItems().find({ campaignId, section: input.section }, { session, projection: { order: 1 } }).sort({ order: -1 }).limit(1).toArray()
        const now = Date.now()
        const id = randomUUID()
        await conclusionItems().insertOne({ ...input, _id: id, campaignId, origin: "master", status: "draft", sources: [], edited: false, order: (last?.order ?? -1) + 1, revision: 1, operation, entryId: null, createdAt: now, updatedAt: now }, { session })
        return id
    })
    if (id) await itemsChanged(master, "escrever", { section: input.section })
}

/** Uma mudança num texto que ainda não foi publicado. O que os jogadores leem é corrigido na entrada do Diário. */
async function change(master: Master, id: string, revision: number, apply: (item: ConclusionItemDoc, session: ClientSession) => Promise<Partial<ConclusionItemDoc>>, action: string) {
    const { campaignId, userId } = master
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        await touchConclusion(campaignId, session)
        const item = await loadItem(campaignId, id, revision, session)
        if (item.status === "published" && !(await isWithdrawn(item, session))) throw new DomainError(409, "Este texto já foi publicado. Corrija ou mude quem vê na entrada do Diário.", "CONCLUSION_PUBLISHED")
        await conclusionItems().updateOne({ _id: id, campaignId }, { $set: { ...(await apply(item, session)), updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    })
    await itemsChanged(master, action, { itemId: id })
}
export const editItem = (master: Master, id: string, revision: number, { title, body }: ConclusionEditInput) =>
    change(master, id, revision, async (item) => ({ title, body, status: item.status === "discarded" ? "discarded" : "draft", edited: item.edited || (item.origin === "ai" && (item.title !== title || item.body !== body)) }), "corrigir")
export async function discardItem(master: Master, id: string, revision: number) {
    let suggested = false
    await change(
        master,
        id,
        revision,
        async (item) => {
            suggested = item.origin === "ai" && item.status === "draft"
            return { status: "discarded" }
        },
        "descartar",
    )
    if (suggested) countSuggestions("conclusion", "discarded")
}
export const restoreItem = (master: Master, id: string, revision: number) =>
    change(
        master,
        id,
        revision,
        async (item, session) => {
            await requireFree(master.campaignId, item, session, item._id)
            // Voltar atrás é uma decisão do mestre sobre este texto: uma rodada nova não o troca.
            return { status: "draft", edited: true }
        },
        "recuperar",
    )

export async function itemsChanged({ campaignId, userId }: Pick<Master, "campaignId" | "userId">, action: string, extra: Record<string, unknown> = {}) {
    await auditConclusion(userId, campaignId, { action, ...extra })
    await notifyConclusion(campaignId, userId)
}
