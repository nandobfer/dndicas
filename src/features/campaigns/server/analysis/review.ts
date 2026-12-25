import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { planOutcomes, type PlanOutcome } from "../../analysis/plan-review"
import { wikiEditSchema, wikiGroupOf, type WikiContent } from "../../analysis/wiki"
import { isStoryFact, JOURNAL_PROPOSAL_KINDS, type JournalEntryKind } from "../../journal/constants"
import { journalVisibilitySchema } from "../../journal/schema"
import { MemberModel } from "../../models"
import { Assets } from "../../models/media"
import { events, type AppliedEntry } from "../../models/recordings"
import { analyses, items, type Evidence, type ItemDoc } from "../../models/session-analysis"
import { missing } from "../access"
import { factsChanged } from "../facts-changed"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { applyPlan, planReviewOf, withdrawPlan } from "./apply-plan"
import { applyState, withdrawState, type StateContext } from "./apply-state"
import { analysisConflict, auditAnalysis, operationKey } from "./commands"
import { withdrawEntry } from "./corrections"
import type { Done } from "./entry-fields"
import { hashOf } from "./items"
import { approvalOf } from "./legacy"
import { completeLinks } from "./links"
import { applyContext, applyProposal, settleProposal } from "./proposals"
import { notifyAnalysis } from "./realtime"
import { loadRecords } from "./records"
import { measureCampaign } from "../telemetry"
import { canonicalId, fixAnalysisId, loadSource } from "./source"

/**
 * Revisão por item (DND-103). Aprovar uma proposta do diário grava a entrada, que já vale para quem a vê; nos demais, marca o
 * que entra na próxima publicação. Cada item exige a revisão que o mestre viu, e a operação repetida não faz nada de novo.
 * Corrigir (DND-132) é reabrir, editar e aprovar outra vez: a entrada troca só o que este item tinha acrescentado.
 */
const line = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
export const textEditSchema = z.strictObject({ title: line(140).optional(), text: line(6000).optional(), about: line(140).optional(), reason: line(500).optional() })
const one = { operation: z.uuid(), item: z.uuid(), revision: z.int().positive() }
const many = { operation: z.uuid(), items: z.array(z.strictObject({ id: z.uuid(), revision: z.int().positive() })).min(1).max(200) }
/** O que fazer com o trecho que o mestre mudou no diário depois da aprovação. */
const changed = z.enum(["keep", "append"]).optional()
const outcome = z.enum(Object.keys(planOutcomes) as [PlanOutcome, ...PlanOutcome[]])
export const reviewCommand = z.discriminatedUnion("kind", [
    z.strictObject({ ...one, kind: z.literal("edit"), content: textEditSchema }),
    z.strictObject({ ...one, kind: z.literal("edit-proposal"), content: wikiEditSchema }),
    z.strictObject({ ...one, kind: z.literal("restore") }),
    /** Proposta para o diário: `entry` é a revisão da entrada comparada, ou `null` para uma entrada nova. */
    z.strictObject({ ...one, kind: z.literal("apply"), entry: z.int().positive().nullable(), changed }),
    z.strictObject({ ...one, kind: z.literal("edit-plan"), content: z.strictObject({ title: line(140).min(1, "Dê um título."), text: line(6000), outcome }) }),
    /** Resultado do roteiro. `entry`: a entrada que já conta o que houve, uma nova ou nenhuma. */
    z.strictObject({ ...one, kind: z.literal("apply-plan"), entry: z.union([z.enum(["new", "none"]), z.string().regex(/^[a-f0-9]{24}$/)]), changed }),
    /** Situação atual: `state` é a revisão que o mestre comparou. Vale na hora para o grupo. */
    z.strictObject({ ...many, kind: z.literal("apply-state"), state: z.int().nonnegative() }),
    /** "Isto não aconteceu": tira do diário, do plano e da situação só o que este item pôs lá. */
    z.strictObject({ ...one, kind: z.literal("withdraw"), changed }),
    /** "Isto aconteceu": o que ficou fora da história vira uma proposta, sem IA. */
    z.strictObject({ ...one, kind: z.literal("happened"), title: line(140).min(1, "Dê um título.") }),
    z.strictObject({ ...many, kind: z.literal("approve") }),
    z.strictObject({ ...many, kind: z.literal("reject") }),
    z.strictObject({ ...many, kind: z.literal("reopen") }),
    z.strictObject({ ...many, kind: z.literal("visibility"), visibility: journalVisibilitySchema }),
])
type Review = z.infer<typeof reviewCommand>
/** O que muda os fatos confirmados: a comparação com o plano é refeita (DND-133). */
const FACTS: ReadonlySet<Review["kind"]> = new Set(["apply", "apply-plan", "withdraw", "approve", "reject", "reopen"])
/** Um fato que nenhuma fonte trouxe, escrito pelo mestre. */
export const factCommand = z.strictObject({ operation: z.uuid(), title: line(140).min(1, "Dê um título."), text: line(6000).min(1, "Conte o que aconteceu."), kind: z.enum(JOURNAL_PROPOSAL_KINDS).default("event") })

const refuse = (message: string, code?: string) => new DomainError(409, message, code)
/** Campos que o mestre corrige em cada tipo de item; o feito calculado pela mesa não se edita. */
function editable(item: ItemDoc): (keyof z.infer<typeof textEditSchema>)[] {
    if (item.group === "recap") return item.section === "summary" ? ["title", "text"] : ["text"]
    if (item.group === "analysis") return ["about", "text"]
    if (item.group === "highlight") return ["title", "text"]
    if (item.group === "state") return ["text"]
    if (item.group === "feat" && item.section === "narrative") return ["title", "reason"]
    return []
}

export async function reviewItems(id: string, user: string, rid: string, input: Review) {
    const kind = `analysis-${input.kind}`
    const refs = "items" in input ? input.items : [{ id: input.item, revision: input.revision }]
    if (new Set(refs.map((ref) => ref.id)).size !== refs.length) throw new DomainError(400, "Há itens repetidos.")
    const commit = () => ownerTransaction(id, user, async (viewer, session) => {
        const key = operationKey(viewer.campaignId, input.operation)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw analysisConflict()
            return { viewer, replay: true, after: [] as Done[], entry: previous.entry }
        }
        // Trava a análise: revisão e publicação ao mesmo tempo não se cruzam.
        const analysis = await analyses().updateOne({ _id: rid, campaignId: viewer.campaignId }, { $set: { updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        if (!analysis.matchedCount) throw missing()
        const found = new Map((await items().find({ _id: { $in: refs.map((ref) => ref.id) }, session: rid }, { session }).toArray()).map((item) => [item._id, item]))
        if (input.kind === "visibility") await checkMembers(viewer, input.visibility, session)
        const after: Done[] = []
        let context: Promise<StateContext> | undefined
        const load = () => (context ??= applyContext(viewer, session, rid))
        let entry: AppliedEntry | undefined
        for (const ref of refs) {
            const item = found.get(ref.id)
            if (!item) throw missing()
            if (item.revision !== ref.revision) throw analysisConflict()
            const { set, unset, done, applied } = await change(viewer, session, item, input, load)
            await items().updateOne({ _id: item._id }, { $set: { ...set, updatedAt: Date.now() }, ...(unset && Object.keys(unset).length ? { $unset: unset } : {}), $inc: { revision: 1 } }, { session })
            after.push(...(done ?? []))
            if (applied) entry = applied
        }
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId: viewer.campaignId, kind, at: Date.now(), ...(entry ? { entry } : {}) }, { session })
        return { viewer, replay: false, after, entry }
    })
    const result = await measureCampaign("analysis.review", commit, { skip: (value) => value.replay })
    if (!result.replay) {
        for (const done of result.after) await done().catch(() => logger.warn({ session: rid }, "Aviso da revisão pendente."))
        await auditAnalysis(user, result.viewer.campaignId, { recording: rid, kind, items: refs.map((ref) => ref.id) })
        await notifyAnalysis({ _id: rid, campaignId: result.viewer.campaignId, createdBy: user })
        if (FACTS.has(input.kind)) await factsChanged(result.viewer.campaignId, result.viewer.ownerId)
    }
    return result.entry ? recorded(result.entry) : { warning: null }
}

type Change = { set: Partial<ItemDoc>; unset?: Partial<Record<keyof ItemDoc, 1>>; done?: Done[]; applied?: Pick<AppliedEntry, "id" | "revision"> }
async function change(viewer: JournalViewer, session: ClientSession, item: ItemDoc, input: Review, load: () => Promise<StateContext>): Promise<Change> {
    const { group } = item
    const wiki = group === "wiki"
    /** Tem efeito fora da análise, e por isso é aprovado com o próprio comando. */
    const own = wiki || group === "plan" || group === "state"
    const written = !!item.applied || !!item.linked || !!item.marked || !!item.stated
    if (input.kind === "happened") {
        if (group !== "outside") throw refuse("Este item já faz parte da história.")
        if (item.became) throw refuse("Este item já virou uma proposta para o diário.")
        const text = String(item.machine.text ?? "")
        const became = await proposeFact(viewer, session, item.session, { title: input.title, text, kind: "event" }, item.evidence, item.alerts)
        return { set: { became } }
    }
    if (group === "outside") throw refuse("O que ficou fora da história não é publicado. Use “Isto aconteceu” para levá-lo ao diário.")
    if (input.kind === "visibility" && group === "state") throw refuse("A situação atual vale para o grupo todo.")
    if (input.kind === "visibility") return { set: { visibility: { mode: input.visibility.mode, memberIds: input.visibility.mode === "members" ? [...new Set(input.visibility.memberIds)] : [] } } }
    if (input.kind === "reopen") {
        if (item.status === "pending") throw refuse("O item já está pendente.")
        return { set: { ...(await keepApproved(viewer, session, item)), status: "pending" } }
    }
    if (input.kind === "reject") {
        if (item.status !== "pending") throw refuse("Reabra o item antes de rejeitar.")
        if (written) throw refuse("Este item já entrou na campanha. Use “Isto não aconteceu” para retirá-lo.")
        return { set: { status: "rejected" } }
    }
    if (input.kind === "withdraw") {
        if (!written) throw refuse("Este item ainda não entrou na campanha. Basta rejeitá-lo.")
        const done = wiki ? await withdrawEntry(viewer, session, (await load()).source, item, input.changed) : group === "plan" ? await withdrawPlan(viewer, session, item, await load(), input.changed) : await withdrawState(viewer, session, item)
        return { set: { status: "rejected" }, unset: { applied: 1, linked: 1, marked: 1, stated: 1, waiting: 1 }, done }
    }
    if (input.kind === "approve" || input.kind === "apply" || input.kind === "apply-plan" || input.kind === "apply-state") {
        if (item.status !== "pending") throw refuse("O item já foi revisado.")
        if (input.kind === "approve") {
            if (own) throw refuse("Aprove as propostas para o diário uma a uma, conferindo a comparação.")
            return { set: { status: "approved" } }
        }
        if (group !== { apply: "wiki", "apply-plan": "plan", "apply-state": "state" }[input.kind]) throw refuse("Este item não é aprovado assim.")
        const context = await load()
        if (input.kind === "apply-state") {
            const { set, done } = await applyState(viewer, session, item, context, input.state)
            return { set: { ...set, status: "approved" }, done: [done] }
        }
        if (input.kind === "apply-plan") {
            const { set, unset, done, entryId } = await applyPlan(viewer, session, item, context, input.entry, input.changed)
            return { set: { ...set, status: "approved" }, unset, done, ...(entryId ? { applied: { id: entryId, revision: set.applied?.revision ?? 0 } } : {}) }
        }
        const { applied, waiting, done, names, kind } = await applyProposal(viewer, session, item, context, input.entry, input.changed)
        const links = await completeLinks(viewer, session, context.source, context.later, { entryId: applied.entryId, names, kind })
        return { set: { status: "approved", applied, waiting }, applied: { id: applied.entryId, revision: applied.revision ?? 0 }, done: [done, ...links] }
    }
    if (item.status === "rejected" || (own && item.status === "approved")) throw refuse("Reabra o item antes de editar.")
    if (input.kind === "restore") return { set: await keepApproved(viewer, session, item), unset: { edit: 1 } }
    if (input.kind === "edit-proposal") {
        if (!wiki) throw refuse("Este item não é uma proposta para o diário.")
        return { set: { ...(await keepApproved(viewer, session, item)), edit: await proposalEdit(viewer, session, item, input.content) } }
    }
    if (input.kind === "edit-plan") {
        if (group !== "plan") throw refuse("Este item não é do roteiro.")
        const { nodeId } = planReviewOf(item)
        if ((input.content.outcome === "improvised") !== (nodeId === null)) throw refuse(nodeId ? "Este item está no plano, então não foi improviso." : "O improviso não está no plano. Para levá-lo ao diário, registre um fato.")
        return { set: { edit: input.content } }
    }
    const allowed = editable(item)
    const content = Object.fromEntries(Object.entries(input.content).filter(([, value]) => value !== undefined))
    if (!Object.keys(content).length || Object.keys(content).some((key) => !(allowed as string[]).includes(key))) throw refuse("Este item não pode ser editado assim.")
    if (Object.entries(content).some(([key, value]) => !value && key !== "about")) throw new DomainError(400, "Preencha o texto do item.")
    return { set: { edit: { ...item.edit, ...content } } }
}

/** Proposta escrita pelo mestre, com ou sem um trecho por trás. Nenhuma etapa a troca nem a apaga. */
async function proposeFact(viewer: JournalViewer, session: ClientSession, analysisId: string, { title, text, kind }: { title: string; text: string; kind: JournalEntryKind }, evidence: Evidence[], alerts: ItemDoc["alerts"]): Promise<string> {
    const _id = randomUUID()
    const machine: WikiContent = { title, kind, text, status: null, aliases: [], relations: [], timeline: isStoryFact(kind, null) ? { order: null, label: "" } : null, attachments: [], mode: "append", target: "new", options: [], conflict: "", base: null }
    const [last] = await items().find({ session: analysisId, group: "wiki" }, { session }).sort({ order: -1 }).limit(1).toArray()
    await items().insertOne(
        {
            _id,
            session: analysisId,
            campaignId: viewer.campaignId,
            group: "wiki",
            section: "entry",
            // Na etapa do tipo dela: se a leitura trouxer o mesmo acontecimento depois, ele é reconhecido.
            stage: `wiki:${wikiGroupOf(kind) ?? "story"}`,
            fingerprint: hashOf("manual", _id),
            order: (last?.order ?? -1) + 1,
            nature: "ocorreu",
            status: "pending",
            machine: { ...machine },
            evidence: evidence.length ? evidence : [{ lineId: null, at: (await loadSource(viewer.campaignId, analysisId, session))?.endedAt ?? Date.now(), from: "manual", ref: `m:${_id}` }],
            alerts,
            manual: true,
            visibility: { mode: "master", memberIds: [] },
            revision: 1,
            updatedAt: Date.now(),
        },
        { session },
    )
    return _id
}

/** Registra um fato à mão, mesmo sem IA e antes de a análise começar. */
export async function addFact(id: string, user: string, target: string, { operation, ...fact }: z.infer<typeof factCommand>): Promise<{ item: string }> {
    const kind = "analysis-fact"
    const result = await ownerTransaction(id, user, async (viewer, session) => {
        const { campaignId } = viewer
        const rid = await canonicalId(campaignId, target)
        const key = operationKey(campaignId, operation)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid || !previous.entry) throw analysisConflict()
            return { campaignId, rid, item: previous.entry.id, replay: true }
        }
        const source = await loadSource(campaignId, rid, session)
        if (!source) throw missing()
        const now = Date.now()
        const known = await analyses().updateOne({ _id: rid, campaignId }, { $set: { updatedAt: now }, $inc: { revision: 1 } }, { session })
        if (!known.matchedCount) {
            if (source.play) await fixAnalysisId(source.play, session)
            await analyses().insertOne({ _id: rid, instance: source.instance, campaignId, createdBy: source.createdBy, status: "disabled", revision: 1, generation: 1, next: 0, published: 0, createdAt: now, updatedAt: now }, { session })
        }
        const item = await proposeFact(viewer, session, rid, fact, [], [])
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId, kind, at: now, entry: { id: item, revision: 1 } }, { session })
        return { campaignId, rid, item, replay: false }
    })
    if (!result.replay) {
        await auditAnalysis(user, result.campaignId, { recording: result.rid, kind, items: [result.item] })
        await notifyAnalysis({ _id: result.rid, campaignId: result.campaignId, createdBy: user })
    }
    return { item: result.item }
}

/** Aprovação de antes da DND-132: guarda o trecho que comprovadamente veio dela antes que a edição da proposta o faça se perder. */
async function keepApproved(viewer: JournalViewer, session: ClientSession, item: ItemDoc): Promise<Partial<ItemDoc>> {
    if (item.group !== "wiki" || !item.applied || item.applied.made) return {}
    const approval = await approvalOf(viewer.campaignId, item, session)
    return approval?.made.text && !approval.gone ? { applied: { ...item.applied, made: approval.made } } : {}
}

async function proposalEdit(viewer: JournalViewer, session: ClientSession, item: ItemDoc, content: z.infer<typeof wikiEditSchema>) {
    const records = await loadRecords(viewer.campaignId, item.session, session)
    // Os registros que o mestre viu ao escolher: só um que surja depois volta a pedir a escolha.
    const { options } = settleProposal(item, records)
    const target = content.target === "new" || content.target === null ? undefined : records.find((record) => record.id === content.target)
    if (content.target && content.target !== "new" && !target) throw refuse("O registro escolhido não existe mais. Escolha outro.")
    const images = new Set((await items().find({ session: item.session, group: "highlight" }, { session }).toArray()).flatMap((row) => row.image?.assetId ?? []))
    const attachments = [...new Set(content.attachments)]
    if (attachments.some((id) => !images.has(id)) || (await Assets.countDocuments({ campaignId: viewer.campaignId, status: "ready", _id: { $in: attachments } }).session(session)) !== attachments.length)
        throw refuse("Uma ilustração escolhida não está mais disponível.")
    return { ...content, attachments, options, base: target?.entry?.revision ?? null }
}

export async function checkMembers(viewer: Pick<JournalViewer, "campaignId">, visibility: z.infer<typeof journalVisibilitySchema>, session: ClientSession) {
    if (visibility.mode !== "members") return
    const members = [...new Set(visibility.memberIds)]
    if (!members.length) throw new DomainError(400, "Escolha ao menos um destinatário.")
    if ((await MemberModel.countDocuments({ campaignId: viewer.campaignId, status: "joined", role: "player", _id: { $in: members } }).session(session)) !== members.length)
        throw new DomainError(400, "Um destinatário não participa mais da campanha.")
}

/** Operações de antes da DND-153 também publicavam a entrada, e guardavam o aviso do que não deu certo. */
const recorded = ({ id, publish, warning }: AppliedEntry) => ({ entryId: id, warning: !publish ? null : warning === undefined ? "A proposta foi aprovada, mas a entrada pode não ter chegado aos jogadores. Confira no diário." : warning })
