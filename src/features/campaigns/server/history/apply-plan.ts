import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { histories } from "../../models/history"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { applyEdit, EMPTY_PLAN } from "../../plan/commands"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanCommand } from "../../plan/schema"
import type { HistoryContent } from "../../history/types"
import { planTree } from "../../plan/tree"
import type { Done } from "../analysis/entry-fields"
import { setStateDraft, stateDrafted, stateRevision } from "../journal/state"
import type { JournalViewer } from "../journal/visibility"
import { contentOf, editPlanIn, planConflict, planEdited, storePlan } from "../plan/plan"
import type { Run } from "./apply"

/**
 * O histórico no plano e na situação (DND-145). O que estava planejado não é reescrito: só entram o vínculo com o que aconteceu, o ponto
 * atual e, a pedido, a próxima sessão. Antes da primeira mudança de cada rodada, uma cópia do plano é guardada.
 */
export interface PlanSeen {
    plan: number
    state: number
}
export const loadPlan = (campaignId: string, session: ClientSession) => CampaignPlans.findOne({ campaignId }).session(session).lean<CampaignPlanDoc>()

const nodeMissing = () => new DomainError(409, "O item do plano escolhido não existe mais. Escolha outro, ou nenhum.", "PLAN_ITEM_MISSING")

/**
 * O item do plano que o mestre viu na sessão. Se o plano mudou ou ele saiu, a sessão não entra sem o vínculo mostrado. A gravação sobre a
 * revisão conferida existe para colidir com uma edição simultânea: só ler deixaria a partida apontar para o que acabou de sair do plano.
 */
export async function planNode(campaignId: string, id: string, seen: PlanSeen, session: ClientSession) {
    const doc = await loadPlan(campaignId, session)
    if ((doc?.revision ?? 0) !== seen.plan) throw planConflict()
    const { byId, ancestorsOf } = planTree(contentOf(doc))
    const node = byId.get(id)
    if (!node) throw nodeMissing()
    const held = await CampaignPlans.updateOne({ campaignId, revision: seen.plan }, { $inc: { linked: 1 } }, { session, timestamps: false })
    if (!held.matchedCount) throw planConflict()
    return { node, chapter: ancestorsOf(id).find((row) => row.kind === "chapter")?.title ?? "" }
}

async function editPlan(viewer: JournalViewer, session: ClientSession, doc: CampaignPlanDoc | null, commands: PlanCommand[], context: PlanSeen, done: Done[]) {
    if ((doc?.revision ?? 0) !== context.plan) throw planConflict()
    const { campaignId } = viewer
    const run = await histories().findOne({ _id: campaignId }, { session, projection: { round: 1, saved: 1 } })
    const round = run?.round ?? 0
    const operation = `history:${round}`
    if (doc) context.plan = await editPlanIn(viewer, doc, commands, operation, session, run?.saved === round || !doc.nodes.length ? "auto" : "import")
    else {
        await storePlan(viewer, null, applyEdit(EMPTY_PLAN, commands), { operation, lastVersion: 0, originalVersion: null }, session)
        context.plan = 1
    }
    await histories().updateOne({ _id: campaignId }, { $set: { saved: round } }, { session })
    const revision = context.plan
    done.push(() => planEdited(viewer, commands, revision))
}

/** Liga o item do plano ao que aconteceu. O que já conta outro acontecimento não é trocado. `first`: aprovação, e não atualização do que já entrou. */
export async function linkEvent({ viewer, session, context, done, applied }: Run, id: string, entryId: string, first: boolean) {
    const doc = await loadPlan(viewer.campaignId, session)
    if (first && (doc?.revision ?? 0) !== context.plan) throw planConflict()
    const node = contentOf(doc).nodes.find((row) => row.id === id)
    if (first && !node) throw nodeMissing()
    if (!node || node.entryId) return
    await editPlan(viewer, session, doc, [{ type: "update", id, changes: { entryId } }], context, done)
    applied.node = { id, before: node.entryId, after: entryId }
}

/** O ponto atual que o mestre confirmou: o "Agora" do plano e a situação no rascunho dele, sem publicar nada. */
export async function applyPoint({ viewer, session, content, context, done, applied, uncertain }: Run) {
    if (!content.text && !content.node && !content.loose.length) throw new DomainError(400, "Escreva onde o grupo está antes de confirmar.")
    const doc = await loadPlan(viewer.campaignId, session)
    const before = doc?.currentNodeId ?? null
    if (content.node && !uncertain && before !== content.node) {
        if (!contentOf(doc).nodes.some((node) => node.id === content.node)) throw nodeMissing()
        await editPlan(viewer, session, doc, [{ type: "set-current", id: content.node }], context, done)
        applied.current = { before, after: content.node }
    }
    const pending = content.loose.map((row) => `- ${row}`).join("\n")
    if (!content.text && !pending) return
    if (Math.max(content.text.length, pending.length) > JOURNAL_LIMITS.stateField) throw new DomainError(400, `A situação e as pontas soltas aceitam até ${JOURNAL_LIMITS.stateField} caracteres cada. Encurte antes de aprovar.`)
    if ((await stateRevision(viewer.campaignId, session)) !== context.state) throw new DomainError(409, "A situação atual mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")
    const was = await setStateDraft(viewer, session, (now) => ({ situation: content.text || now.situation, pendingDecision: pending || now.pendingDecision }))
    context.state++
    applied.state = { situation: { before: was.situation, after: content.text || was.situation }, pendingDecision: { before: was.pendingDecision, after: pending || was.pendingDecision } }
    done.push(() => stateDrafted(viewer))
}

/** Os itens de uma próxima preparação. `ids`: os dos capítulos e, por último, o da sessão, que fica no primeiro. */
export const chaptersOf = ({ chapters, next }: { chapters: HistoryContent["chapters"]; next: NonNullable<HistoryContent["next"]> }) => (chapters.length ? chapters : [{ title: next.title, text: "" }])
export function nextCommands(content: Parameters<typeof chaptersOf>[0], ids: readonly string[]): PlanCommand[] {
    const cut = (text: string) => text.slice(0, PLAN_LIMITS.text)
    return [
        ...chaptersOf(content).map(({ title, text }, i): PlanCommand => ({ type: "add", id: ids[i]!, kind: "chapter", parentId: null, index: null, changes: { title, summary: cut(text), status: "suggested" } })),
        { type: "add", id: ids.at(-1)!, kind: "session", parentId: ids[0]!, index: null, changes: { title: content.next.title, summary: cut(content.next.text), status: "suggested" } },
    ]
}

/** Próxima preparação: com uma sessão planejada, só registra que o mestre a leu; sem ela, até três capítulos e uma sessão, como "Sugerido". */
export async function applyNext({ viewer, session, items, content, context, done, applied }: Run) {
    if (!items.some((item) => item.kind === "point" && item.status === "approved")) throw new DomainError(409, "Confirme primeiro o ponto atual da campanha.", "POINT_REQUIRED")
    if (!content.next) return
    const doc = await loadPlan(viewer.campaignId, session)
    const next = { chapters: content.chapters, next: content.next }
    const ids = [...chaptersOf(next).map(() => randomUUID()), randomUUID()]
    await editPlan(viewer, session, doc, nextCommands(next, ids), context, done)
    applied.added = ids
}
export { editPlan as editHistoryPlan }
