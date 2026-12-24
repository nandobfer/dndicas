import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AtlasJourneys } from "../../models/atlas"
import { storyTimes } from "../../models/arcs"
import { JournalEntries } from "../../models/journal"
import { CampaignPlans } from "../../models/plan"
import { plays } from "../../models/plays"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { auditStory, notifyArcs } from "./realtime"

/** Toda gravação de arcos e tempo passa por aqui (DND-141): dono, transação, pedido repetido, auditoria e aviso. */
const OPERATIONS = 60
export const arcConflict = () => new DomainError(409, "Isto mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")
export const arcGone = (what: string) => new DomainError(404, `${what} não existe mais.`, "NOT_FOUND")
const invalid = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")

/** Avança a contagem da campanha. Duas gravações simultâneas disputam este documento: uma espera e relê o que a outra deixou. */
export async function advance(campaignId: string, session: ClientSession, operation?: string): Promise<number> {
    const doc = await storyTimes().findOneAndUpdate(
        { _id: campaignId },
        { $setOnInsert: { calendar: null, revision: 0, ...(operation ? {} : { operations: [] }) }, $set: { updatedAt: Date.now() }, $inc: { seq: 1 }, ...(operation ? { $push: { operations: { $each: [operation], $slice: -OPERATIONS } } } : {}) },
        { upsert: true, returnDocument: "after", session },
    )
    return doc!.seq
}

export interface Writing {
    viewer: JournalViewer
    session: ClientSession
    seq: number
}
/** `fn` devolve o que fazer depois do commit; pode rodar mais de uma vez. */
export async function writeStory(master: Master, operation: string, audit: Record<string, unknown>, fn: (writing: Writing) => Promise<(() => Promise<unknown>)[] | void>) {
    const { campaignId, userId } = master
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        if (await storyTimes().findOne({ _id: campaignId, operations: operation }, { session, projection: { _id: 1 } })) return null
        const seq = await advance(campaignId, session, operation)
        const done = (await fn({ viewer, session, seq })) ?? []
        // O pedido repetido para acima: uma operação, um evento.
        await auditStory(userId, campaignId, { ...audit, operation }, session)
        return { viewer, done }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? arcConflict() : error
    })
    if (!result) return
    for (const run of result.done) await run()
    await notifyArcs(campaignId, result.viewer.ownerId)
}

export interface Links {
    playId?: string | null
    entryId?: string | null
    routeId?: string | null
    nodeId?: string | null
    arcId?: string | null
}
/** Só o que entrou agora precisa existir: algo removido depois não impede salvar outra alteração. */
export async function checkLinks(campaignId: string, now: Links, before: Links | null, session: ClientSession) {
    const added = (key: keyof Links) => (now[key] && now[key] !== before?.[key] ? now[key] : null)
    const [playId, entryId, routeId, nodeId, arcId] = (["playId", "entryId", "routeId", "nodeId", "arcId"] as const).map(added)
    if (playId && !(await plays().findOne({ _id: playId, campaignId }, { session, projection: { _id: 1 } }))) throw invalid("Esta sessão não existe mais na campanha.")
    if (entryId && !(await JournalEntries.exists({ _id: entryId, campaignId, deletedAt: null }).session(session))) throw invalid("Esta entrada do diário não existe mais.")
    if (routeId && !(await AtlasJourneys.exists({ _id: routeId, campaignId }).session(session))) throw invalid("Este trajeto não está mais no atlas.")
    if (nodeId && !(await CampaignPlans.exists({ campaignId, "nodes.id": nodeId }).session(session))) throw invalid("Este item não está mais no plano.")
    if (arcId && !(await CampaignPlans.exists({ campaignId, "arcs.id": arcId }).session(session))) throw invalid("Este arco não está mais no plano.")
}
