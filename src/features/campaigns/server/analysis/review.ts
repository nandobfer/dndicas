import type { ClientSession } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { wikiEditSchema } from "../../analysis/wiki"
import { journalVisibilitySchema } from "../../journal/schema"
import { MemberModel } from "../../models"
import { Assets } from "../../models/media"
import { events, type AppliedEntry } from "../../models/recordings"
import { analyses, items, type ItemDoc } from "../../models/session-analysis"
import { missing } from "../access"
import { entryCreated, entryUpdated, ownerTransaction, publishEntry } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { analysisConflict, auditAnalysis, operationKey } from "./commands"
import { applyProposal, settleProposal } from "./proposals"
import { notifyAnalysis } from "./realtime"
import { loadRecords } from "./records"

/**
 * Revisão por item (DND-103). Aprovar uma proposta do diário leva o conteúdo ao rascunho da entrada; nos demais, marca o
 * que entra na próxima publicação. Cada item exige a revisão que o mestre viu, e a operação repetida não faz nada de novo.
 */
const line = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
export const textEditSchema = z.strictObject({ title: line(140).optional(), text: line(6000).optional(), about: line(140).optional(), reason: line(500).optional() })
const one = { operation: z.uuid(), item: z.uuid(), revision: z.int().positive() }
const many = { operation: z.uuid(), items: z.array(z.strictObject({ id: z.uuid(), revision: z.int().positive() })).min(1).max(200) }
export const reviewCommand = z.discriminatedUnion("kind", [
    z.strictObject({ ...one, kind: z.literal("edit"), content: textEditSchema }),
    z.strictObject({ ...one, kind: z.literal("edit-proposal"), content: wikiEditSchema }),
    z.strictObject({ ...one, kind: z.literal("restore") }),
    /** Proposta para o diário: `entry` é a revisão da entrada comparada, ou `null` para uma entrada nova. */
    z.strictObject({ ...one, kind: z.literal("apply"), entry: z.int().positive().nullable(), publish: z.boolean().default(false) }),
    z.strictObject({ ...many, kind: z.literal("approve") }),
    z.strictObject({ ...many, kind: z.literal("reject") }),
    z.strictObject({ ...many, kind: z.literal("reopen") }),
    z.strictObject({ ...many, kind: z.literal("visibility"), visibility: journalVisibilitySchema }),
])
type Review = z.infer<typeof reviewCommand>
type After = (() => Promise<void>) | undefined

const refuse = (message: string) => new DomainError(409, message)
/** Campos que o mestre corrige em cada tipo de item; o feito calculado pela mesa não se edita. */
function editable(item: ItemDoc): (keyof z.infer<typeof textEditSchema>)[] {
    if (item.group === "recap") return item.section === "summary" ? ["title", "text"] : ["text"]
    if (item.group === "analysis") return ["about", "text"]
    if (item.group === "highlight") return ["title", "text"]
    if (item.group === "feat" && item.section === "narrative") return ["title", "reason"]
    return []
}

export async function reviewItems(id: string, user: string, rid: string, input: Review) {
    const kind = `analysis-${input.kind}`
    const refs = "items" in input ? input.items : [{ id: input.item, revision: input.revision }]
    if (new Set(refs.map((ref) => ref.id)).size !== refs.length) throw new DomainError(400, "Há itens repetidos.")
    const result = await ownerTransaction(id, user, async (viewer, session) => {
        const key = operationKey(viewer.campaignId, input.operation)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid || (input.kind === "apply" && previous.entry?.publish !== input.publish)) throw analysisConflict()
            return { viewer, key, replay: true, after: [] as After[], entry: previous.entry }
        }
        // Trava a análise: revisão e publicação ao mesmo tempo não se cruzam.
        const analysis = await analyses().updateOne({ _id: rid, campaignId: viewer.campaignId }, { $set: { updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        if (!analysis.matchedCount) throw missing()
        const found = new Map((await items().find({ _id: { $in: refs.map((ref) => ref.id) }, session: rid }, { session }).toArray()).map((item) => [item._id, item]))
        if (input.kind === "visibility") await checkMembers(viewer, input.visibility, session)
        const after: After[] = []
        let entry: AppliedEntry | undefined
        for (const ref of refs) {
            const item = found.get(ref.id)
            if (!item) throw missing()
            if (item.revision !== ref.revision) throw analysisConflict()
            const { set, unset, done, applied } = await change(viewer, session, item, input)
            await items().updateOne({ _id: item._id }, { $set: { ...set, updatedAt: Date.now() }, ...(unset ? { $unset: unset } : {}), $inc: { revision: 1 } }, { session })
            after.push(done)
            if (applied && input.kind === "apply") entry = { ...applied, publish: input.publish }
        }
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId: viewer.campaignId, kind, at: Date.now(), ...(entry ? { entry } : {}) }, { session })
        return { viewer, key, replay: false, after, entry }
    })
    if (!result.replay) {
        for (const done of result.after) await done?.().catch(() => logger.warn({ session: rid }, "Aviso da revisão pendente."))
        await auditAnalysis(user, result.viewer.campaignId, { recording: rid, kind, items: refs.map((ref) => ref.id) })
        await notifyAnalysis({ _id: rid, campaignId: result.viewer.campaignId, createdBy: user })
    }
    if (!result.entry) return { warning: null }
    return result.replay ? recorded(result.entry) : publishApplied(result.viewer, result.key, result.entry)
}

type Change = { set: Partial<ItemDoc>; unset?: Partial<Record<keyof ItemDoc, 1>>; done?: () => Promise<void>; applied?: Pick<AppliedEntry, "id" | "revision"> }
async function change(viewer: JournalViewer, session: ClientSession, item: ItemDoc, input: Review): Promise<Change> {
    const wiki = item.group === "wiki"
    if (input.kind === "visibility") return { set: { visibility: { mode: input.visibility.mode, memberIds: input.visibility.mode === "members" ? [...new Set(input.visibility.memberIds)] : [] } } }
    if (input.kind === "reopen") {
        if (item.status === "pending") throw refuse("O item já está pendente.")
        return { set: { status: "pending" } }
    }
    if (input.kind === "reject") {
        if (item.status !== "pending") throw refuse("Reabra o item antes de rejeitar.")
        return { set: { status: "rejected" } }
    }
    if (input.kind === "approve" || input.kind === "apply") {
        if (item.status !== "pending") throw refuse("O item já foi revisado.")
        if ((input.kind === "apply") !== wiki) throw refuse("Aprove as propostas para o diário uma a uma, conferindo a comparação.")
        if (input.kind === "approve") return { set: { status: "approved" } }
        const { entryId, revision, change } = await applyProposal(viewer, session, item, await loadRecords(viewer.campaignId, item.session, session), input.entry)
        return { set: { status: "approved", applied: { entryId, at: Date.now() } }, applied: { id: entryId, revision }, done: () => (change ? entryUpdated(viewer, entryId, change) : entryCreated(viewer, entryId)) }
    }
    if (item.status === "rejected" || (wiki && item.status === "approved")) throw refuse("Reabra o item antes de editar.")
    if (input.kind === "restore") return { set: {}, unset: { edit: 1 } }
    if (input.kind === "edit-proposal") {
        if (!wiki) throw refuse("Este item não é uma proposta para o diário.")
        return { set: { edit: await proposalEdit(viewer, session, item, input.content) } }
    }
    const allowed = editable(item)
    const content = Object.fromEntries(Object.entries(input.content).filter(([, value]) => value !== undefined))
    if (!Object.keys(content).length || Object.keys(content).some((key) => !(allowed as string[]).includes(key))) throw refuse("Este item não pode ser editado assim.")
    if (Object.entries(content).some(([key, value]) => !value && key !== "about")) throw new DomainError(400, "Preencha o texto do item.")
    return { set: { edit: { ...item.edit, ...content } } }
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

/**
 * "Aprovar e publicar": a aprovação já está gravada, e só a revisão que ela produziu pode ir ao ar. Se a entrada mudou nesse
 * meio-tempo ou a publicação falhar, vira aviso. O resultado fica na operação, e repeti-la nunca publica de novo.
 */
async function publishApplied(viewer: JournalViewer, key: string, entry: AppliedEntry) {
    if (!entry.publish) return { entryId: entry.id, warning: null }
    let warning: string | null = null
    try {
        await publishEntry(viewer.campaignId, viewer.userId, entry.id, entry.revision, "")
    } catch (error) {
        const reason = !(error instanceof DomainError) ? "Publique pelo diário." : error.code === "REVISION_CONFLICT" ? "Ela mudou depois da aprovação: confira e publique pelo diário." : error.message
        warning = `A proposta foi aprovada, mas a entrada não foi publicada. ${reason}`
    }
    await events().updateOne({ _id: key }, { $set: { "entry.warning": warning } }).catch(() => logger.warn({ operation: key }, "Resultado da publicação não registrado."))
    return { entryId: entry.id, warning }
}
/** Sem resultado gravado, a primeira tentativa caiu ou ainda está em curso. */
const recorded = ({ id, publish, warning }: AppliedEntry) => ({ entryId: id, warning: !publish ? null : warning === undefined ? "A proposta foi aprovada, mas a publicação não foi confirmada. Confira a entrada no diário." : warning })
