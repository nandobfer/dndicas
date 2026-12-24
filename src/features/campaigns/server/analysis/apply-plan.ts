import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { contribute, isIntact, revise, type Addition } from "../../analysis/contribution"
import { MARK_OF_OUTCOME, type PlanReviewContent } from "../../analysis/plan-review"
import { isMasterKind } from "../../journal/constants"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { plays, type PlayDoc } from "../../models/plays"
import type { ItemDoc } from "../../models/session-analysis"
import type { SceneMark } from "../../play/constants"
import type { JournalViewer } from "../journal/visibility"
import { livedEntries } from "../plan/facts"
import { contentOf, editPlanIn, planEdited } from "../plan/plan"
import { notifyPlay } from "../plays/realtime"
import { withdrawEntry } from "./corrections"
import { effective } from "./dto"
import { createFrom, EMPTY_ADDITION, entrySources, fieldsOf, liveEntry, nextOrder, saveFields, type Done } from "./entry-fields"
import { editWith } from "./epochs"
import { approvalOf } from "./legacy"
import { textChanged, textUnknown, type ApplyContext, type OnChanged } from "./proposals"

/**
 * O resultado do roteiro na partida e no plano (DND-132). "Aconteceu" liga o item do plano a uma entrada marcada como acontecida, que é o
 * que o plano entende por vivido. Adiada, pulada e improviso ficam só na partida.
 */
export const planReviewOf = (item: Pick<ItemDoc, "machine" | "edit">) => effective(item) as unknown as PlanReviewContent
const refuse = (message: string, code?: string) => new DomainError(409, message, code)

/** `new`: o acontecimento vira uma entrada; `none`: só registra na partida; senão, a entrada que já conta o que houve. */
export type PlanChoice = "new" | "none" | (string & {})
type Result = { set: Partial<ItemDoc>; unset: Partial<Record<keyof ItemDoc, 1>>; done: Done[]; entryId?: string }

/** A marca do Escudo passa a dizer o mesmo que a revisão. */
async function markScene(viewer: JournalViewer, session: ClientSession, play: PlayDoc, sceneId: string, mark: SceneMark | null): Promise<Done[]> {
    const before = play.scenes[sceneId]
    if ((before?.mark ?? null) === mark) return []
    await plays().updateOne({ _id: play._id, campaignId: viewer.campaignId }, { $set: { [`scenes.${sceneId}`]: { mark, at: Date.now(), revision: (before?.revision ?? 0) + 1 } }, $inc: { revision: 1 } }, { session })
    return [() => notifyPlay(viewer.campaignId, viewer.ownerId)]
}

async function linkNode(viewer: JournalViewer, session: ClientSession, analysisId: string, nodeId: string, entryId: string | null): Promise<{ before: string | null; done: Done[] } | null> {
    const doc = await CampaignPlans.findOne({ campaignId: viewer.campaignId }).session(session).lean<CampaignPlanDoc>()
    const node = contentOf(doc).nodes.find((row) => row.id === nodeId)
    // A cena pode ter saído do plano depois da partida: o que aconteceu continua registrado nela.
    if (!doc || !node) return null
    if (node.entryId === entryId) return { before: node.entryId, done: [] }
    const commands = [{ type: "update" as const, id: nodeId, changes: { entryId } }]
    const revision = await editPlanIn(viewer, doc, commands, `review:${analysisId}`, session)
    return { before: node.entryId, done: [() => planEdited(viewer, commands, revision)] }
}

export async function applyPlan(viewer: JournalViewer, session: ClientSession, item: ItemDoc, { source, later }: ApplyContext, choice: PlanChoice, changed?: OnChanged): Promise<Result> {
    const { nodeId, kind, title, text, outcome } = planReviewOf(item)
    const { play } = source
    if (!play) throw refuse("Esta gravação não está mais ligada a uma partida.")
    const set: Partial<ItemDoc> = {}
    const done: Done[] = []
    const mark = MARK_OF_OUTCOME[outcome]
    if (nodeId && kind === "scene" && mark) {
        done.push(...(await markScene(viewer, session, play, nodeId, mark)))
        set.marked = { before: item.marked ? item.marked.before : (play.scenes[nodeId]?.mark ?? null), after: mark }
    }
    if (outcome !== "happened" || choice === "none") {
        const undone = await unlink(viewer, session, item)
        return { set, unset: { applied: 1, linked: 1 }, done: [...done, ...undone, ...(await withdrawEntry(viewer, session, source, item, changed))] }
    }
    if (kind === "session" && play.closing?.finished !== true) throw refuse("Esta sessão continua em outro dia. Diga no encerramento que ela terminou antes de dá-la como vivida.", "SESSION_CONTINUES")

    const sources = entrySources(source, item.evidence)
    const applied = item.applied && (choice === "new" || choice === item.applied.entryId) ? item.applied : undefined
    if (item.applied && !applied) done.push(...(await withdrawEntry(viewer, session, source, item, changed)))
    const known = applied ?? (choice === "new" ? undefined : { entryId: choice })
    const doc = known && /^[a-f0-9]{24}$/.test(known.entryId) ? await liveEntry(viewer.campaignId, known.entryId, session) : null
    if (choice !== "new" && (!doc || isMasterKind(doc.kind))) throw refuse("A entrada escolhida não existe mais. Escolha outra.")
    let entryId: string
    if (doc) {
        const fields = fieldsOf(doc)
        const own: Addition = { ...EMPTY_ADDITION, sources, happened: true }
        const { made: was, unknown } = (applied && (await approvalOf(viewer.campaignId, item, session))) || {}
        if (was && (unknown || was.text)) {
            if (unknown || !isIntact(fields.body, was)) {
                if (!changed) throw unknown ? textUnknown() : textChanged()
                if (changed === "append") own.text = text
            } else own.text = text
        }
        if (was?.timeline && fields.timeline) own.timeline = fields.timeline
        const { entry, contribution } = was ? revise(fields, was, own) : contribute(fields, own)
        entryId = String(doc._id)
        const same = JSON.stringify(entry) === JSON.stringify(fields)
        if (!same) done.push(await saveFields(viewer, session, doc, entry, { source, item: item._id, made: contribution, edit: (from, made, held) => editWith({ ...own, text: made?.text && !(unknown && changed === "keep") ? text : "" }, changed === "append", undefined, unknown)(from, made, held) }))
        const revision = doc.revision + (same ? 0 : 1)
        set.applied = { entryId, at: Date.now(), made: contribution, title: entry.title, ...(applied?.created ? { created: true, ...(applied.revision === doc.revision ? { revision } : {}) } : { revision }) }
    } else {
        const born = await createFrom(viewer, session, source, item, kind === "session" ? "chapter" : "event", title, { ...EMPTY_ADDITION, text, sources, timeline: { order: await nextOrder(viewer.campaignId, later, session), label: "" }, happened: true })
        done.push(born.done)
        set.applied = born.applied
        entryId = born.applied.entryId
    }
    if (nodeId) {
        const link = await linkNode(viewer, session, source.id, nodeId, entryId)
        if (link) {
            done.push(...link.done)
            set.linked = { nodeId, entryId, before: item.linked ? item.linked.before : link.before }
        }
    }
    return { set, unset: {}, done, entryId }
}

/** Devolve o item do plano ao que era, se ele ainda aponta para a entrada desta revisão. */
async function unlink(viewer: JournalViewer, session: ClientSession, { linked, session: analysisId }: ItemDoc): Promise<Done[]> {
    if (!linked) return []
    const doc = await CampaignPlans.findOne({ campaignId: viewer.campaignId }).session(session).lean<CampaignPlanDoc>()
    const content = contentOf(doc)
    if (content.nodes.find((node) => node.id === linked.nodeId)?.entryId !== linked.entryId) return []
    const before = linked.before && (await livedEntries(viewer.campaignId, { nodes: content.nodes.map((node) => (node.id === linked.nodeId ? { ...node, entryId: linked.before } : node)) }, session)).has(linked.before) ? linked.before : null
    return (await linkNode(viewer, session, analysisId, linked.nodeId, before))?.done ?? []
}

export async function withdrawPlan(viewer: JournalViewer, session: ClientSession, item: ItemDoc, { source }: Pick<ApplyContext, "source">, changed?: OnChanged): Promise<Done[]> {
    const { nodeId } = planReviewOf(item)
    const { play } = source
    const marked = item.marked && nodeId && play && play.scenes[nodeId]?.mark === item.marked.after ? await markScene(viewer, session, play, nodeId, item.marked.before) : []
    return [...marked, ...(await unlink(viewer, session, item)), ...(await withdrawEntry(viewer, session, source, item, changed))]
}
