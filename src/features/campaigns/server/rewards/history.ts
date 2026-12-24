import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { detailFieldsOf, emptyDetails } from "../../journal/details"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { playNotes, plays, type PlayDoc } from "../../models/plays"
import type { RewardChange, RewardLine, RewardMoveDoc } from "../../models/rewards"
import { PLAY_LIMITS } from "../../play/constants"
import { amountText } from "../../rewards/rules"
import type { EntryChange } from "../journal/publication"
import { bodyIndex } from "../journal/dto"
import { subjectIds } from "../journal/subjects"
import type { JournalViewer } from "../journal/visibility"
import { rewriteEntry } from "../world/links"

/** A entrega no diário e no Registro da partida (DND-138), dentro da mesma transação. */

/**
 * "Com quem está" do registro do item segue a posse, sem mudar quem vê a entrada. Com mais de um dono, ou quando o personagem não tem
 * registro, o campo fica vazio. Ao desfazer tudo, volta o que o mestre tinha posto, a menos que ele o tenha mudado depois.
 */
export async function followHolder(viewer: JournalViewer, line: RewardLine, session: ClientSession): Promise<EntryChange | null> {
    if (line.type === "narrative" || line.ref?.type !== "entry") return null
    const { campaignId, userId } = viewer
    const doc = await JournalEntries.findOne({ campaignId, _id: line.ref.id, deletedAt: null }).session(session).lean<JournalEntryDoc>()
    if (!doc || !detailFieldsOf(doc.kind).includes("holder")) return null
    const current = doc.draft.details?.holder ?? null
    const [only, second] = line.holdings
    const memory = line.holder ?? { before: current, set: current }
    let next = memory.before
    if (only) next = second ? null : await recordOf(campaignId, only.characterId, session)
    else if (current !== memory.set) next = current
    line.holder = { before: memory.before, set: next }
    if (next === current) return null
    const draft = { ...doc.draft, details: { ...emptyDetails(), ...doc.draft.details, holder: next } }
    return rewriteEntry(doc, { ...draft, ...bodyIndex(draft) }, { userId }, session)
}
async function recordOf(campaignId: string, characterId: string, session: ClientSession): Promise<string | null> {
    const row = await JournalEntries.findOne({ campaignId, deletedAt: null, "draft.subject.kind": "character", "draft.subject.id": subjectIds([characterId]) }).select({ _id: 1 }).session(session).lean()
    return row && String(row._id)
}

function factText(title: string, changes: readonly RewardChange[]) {
    const groups = new Map<string, { head: string; parts: string[] }>()
    for (const change of changes) {
        const to = change.to?.name ?? ""
        const head = change.from ? `${change.from.name} passou para ${to}` : `${to} recebeu`
        const group = groups.get(head) ?? { head, parts: [] }
        group.parts.push(amountText(change.name, change, change.type))
        groups.set(head, group)
    }
    const text = [...groups.values()].map(({ head, parts }) => `${head}: ${parts.join(", ")}`).join("; ")
    return `${text}${title ? ` (${title})` : ""}.`.slice(0, PLAY_LIMITS.note)
}

export const openPlay = (campaignId: string, session?: ClientSession) => plays().findOne({ campaignId, status: "open" }, { session })

/** Com uma partida aberta, a entrega vira um fato do Registro dela, que segue para a revisão da sessão. */
export async function recordFact(play: PlayDoc | null, title: string, changes: readonly RewardChange[], session: ClientSession): Promise<RewardMoveDoc["note"]> {
    if (!play) return null
    const { _id: playId, campaignId } = play
    if ((await playNotes().countDocuments({ campaignId, playId, removedAt: null }, { session })) >= PLAY_LIMITS.notes) return null
    const noteId = randomUUID()
    await playNotes().insertOne({ _id: noteId, campaignId, playId, kind: "fact", text: factText(title, changes), sceneId: play.current.sceneId, at: Date.now(), revision: 1, removedAt: null }, { session })
    await plays().updateOne({ _id: playId, campaignId }, { $inc: { revision: 1 } }, { session })
    return { playId, noteId }
}
/** Desfazer tira o fato. Se a revisão já leu a partida, ela volta à fila, que a marca como desatualizada. */
export async function withdrawFact(campaignId: string, note: RewardMoveDoc["note"], session: ClientSession): Promise<string | null> {
    if (!note) return null
    const removed = await playNotes().updateOne({ _id: note.noteId, campaignId, removedAt: null }, { $set: { removedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    if (!removed.modifiedCount) return null
    const play = await plays().findOne({ _id: note.playId, campaignId }, { session })
    if (!play) return null
    await plays().updateOne({ _id: play._id }, { $inc: { revision: 1 }, ...(play.status === "closed" && play.analysisId ? { $set: { analyze: randomUUID() } } : {}) }, { session })
    return play._id
}
