import { randomUUID } from "node:crypto"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { recordAudit, AcaoAuditoria, dbConnect } from "@/lib/db"
import { logger } from "@/lib/logger"
import { MADDOX_CAMPAIGN_AUDIT_ENTITY } from "../../constants"
import { MaddoxCampaignModel, MaddoxInterviewModel, type IMaddoxCampaign } from "../../models"
import { runs, versions, type PlanRun } from "../../models/maddox-plan"
import type { PlanPointer, Preparation } from "../../plan-types"
import { changed, loadMembership } from "../campaigns"
import { progressionModeOf } from "../progression-mode"
import { measurePlan } from "./telemetry"

export const retrySchema = z.strictObject({ revision: z.uuid(), confirmCharge: z.boolean().optional() })
export const preferenceSchema = z.strictObject({ revision: z.uuid(), answer: z.string().trim().min(1) })
const stale = () => new DomainError(409, "A preparação mudou. Atualize a campanha.", "PLAN_CHANGED")
export const auditPlan = (userId: string, entidadeId: string, revision: string, operation: string) =>
    recordAudit({ userId, entidadeId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, acao: AcaoAuditoria.ATUALIZAR, depois: { revision, operation } })

export function revised({ source, agreements, preference, answer }: PlanPointer): PlanPointer {
    return { source, agreements, preference, answer, revision: randomUUID(), confirmed: Date.now() }
}

// A entrevista guarda a confirmação até a campanha e a fila terem recebido a mesma revisão.
export async function confirmPending(campaignId: string) {
    const sealed = await MaddoxInterviewModel.findOne({ campaignId, kind: "scenario", status: "done", scenarioCommit: { $exists: true } }).select("scenarioCommit").lean()
    const commit = sealed?.scenarioCommit
    if (commit) await MaddoxCampaignModel.updateOne(
        { _id: campaignId, "scenarioInterview.status": { $ne: "done" }, status: { $in: ["interview", "lobby"] } },
        { $set: commit.fields },
    )
    const c = await MaddoxCampaignModel.findById(campaignId).lean<IMaddoxCampaign>()
    const p = c?.plan
    if (!c || c.status !== "lobby" || !p || p.current || c.scenarioInterview.status !== "done") return
    const filter = { _id: c._id, "plan.revision": p.revision }
    if (p.pending) {
        const interview = { _id: p.source, campaignId: c._id, kind: "scenario" as const }
        await MaddoxInterviewModel.updateOne({ ...interview, status: { $ne: "done" } },
            { $set: { status: "done", completedAt: new Date(p.confirmed), generating: null, result: p.pending.data } })
        if (!(await MaddoxInterviewModel.exists({ ...interview, status: "done" }))) throw stale()
        await MaddoxCampaignModel.updateOne(filter, { $unset: { "plan.pending": 1 } })
    }
    const { instance } = await import("@/features/campaigns/server/materials/uploads")
    const idea = [c.setting, `Abertura: ${c.openingSituation}`, ...p.agreements, p.answer && `${p.preference}: ${p.answer}`,
        JSON.stringify({ rigor: c.rigor, progressão: progressionModeOf(c), nível: c.startingLevel, estágio: c.startingStage, catálogo: c.worldCatalog })].filter(Boolean).join("\n\n")
    const doc: PlanRun = {
        _id: p.revision, campaignId, instance: instance(), ownerId: c.ownerId, interview: p.source,
        state: p.preference && !p.answer ? "awaiting-preference" : "queued",
        config: { materials: [], freedom: "balanced", chapters: null, levels: null, houseRules: "", idea },
        revision: 1, generation: 1, known: [], progress: { stage: "read", done: 0, total: 0 },
        gaps: [], trimmed: 0, contradictions: [], swapped: [], attempts: 0, next: 0, sending: [],
        startedAt: p.confirmed, updatedAt: Date.now(),
    }
    const result = await runs().updateOne({ _id: p.revision }, { $setOnInsert: doc }, { upsert: true })
    if (sealed && commit) await MaddoxInterviewModel.updateOne({ _id: sealed._id, "scenarioCommit.revision": commit.revision }, { $unset: { scenarioCommit: 1 } })
    if ((await MaddoxCampaignModel.updateOne({ ...filter, "scenarioInterview.counted": { $ne: true } }, { $set: { "scenarioInterview.counted": true } }, { timestamps: false })).modifiedCount) measurePlan("confirmed")
    if (result.upsertedCount) {
        await auditPlan(c.ownerId, campaignId, p.revision, "maddox.plan.confirmed")
    }
}

export function project(p: PlanPointer, run: Pick<PlanRun,"state"|"progress"|"failure"> | null, owner: boolean): Preparation {
    const state = run?.state ?? "queued"
    return {
        revision: p.revision, state, ready: state === "ready" && p.current === p.revision,
        stage: run?.progress.stage,
        ...(owner && state === "failed" ? { retry: true, uncertain: run?.failure === "interrupted", configuration: run?.failure === "unavailable" } : {}),
        ...(owner && state === "awaiting-preference" ? { question: `Que preferência deve prevalecer sobre ${p.preference}?` } : {}),
    }
}

export async function preparationOf(c: Pick<IMaddoxCampaign,"_id"|"plan"|"status"|"ownerId">, userId: string): Promise<Preparation | undefined> {
    if (!c.plan || c.status !== "lobby") return
    const campaignId = String(c._id)
    const run = await runs().findOne({ _id: c.plan.revision, campaignId }, { projection: { state: 1, progress: 1, failure: 1 } })
    const result = project(c.plan, run, c.ownerId === userId)
    if (result.ready) result.ready = Boolean(await versions().findOne({ _id: c.plan.current, campaignId }, { projection: { _id: 1 } }))
    if (!result.ready) scheduleRecovery(campaignId)
    return result
}

export async function command(campaignId: string, userId: string, input: z.infer<typeof retrySchema> | z.infer<typeof preferenceSchema>) {
    const { campaign, member } = await loadMembership(campaignId, userId)
    if (!member || campaign.ownerId !== userId) throw new DomainError(403, "Só o dono pode retomar a preparação.", "FORBIDDEN")
    const { revision } = input
    if (campaign.status !== "lobby" || campaign.plan?.revision !== revision) throw stale()
    if ("answer" in input) {
        if (!campaign.plan.preference || campaign.plan.answer || campaign.plan.pending || !await runs().findOne({ _id: revision, campaignId, state: "awaiting-preference" })) throw stale()
        const plan = revised({ ...campaign.plan, answer: input.answer })
        const saved = await MaddoxCampaignModel.updateOne({ _id: campaign._id, status: "lobby", "plan.revision": revision }, { $set: { plan } })
        if (!saved.modifiedCount) throw stale()
        await runs().updateOne({ _id: revision, campaignId }, { $set: { state: "superseded" } })
        await confirmPending(campaignId)
    } else {
        const updated = await runs().updateOne({ _id: revision, campaignId, state: "failed", ...(!input.confirmCharge ? { failure: { $ne: "interrupted" as const } } : {}) },
            { $set: { state: "queued", next: 0, sending: [], attempts: 0 }, $inc: { retries: 1 }, $unset: { failure: 1, until: 1, claim: 1 } })
        if (!updated.modifiedCount) throw stale()
        measurePlan("retry")
    }
    await auditPlan(userId, campaignId, revision, "answer" in input ? "maddox.plan.preference" : "maddox.plan.retry")
    scheduleRecovery(campaignId, true)
    await changed(campaign._id)
    return { accepted: true }
}

const scheduled = new Set<string>()
function scheduleRecovery(id: string, immediate = false) {
    if (!immediate && scheduled.has(id)) return
    scheduled.add(id)
    setTimeout(() => scheduled.delete(id), 15000).unref?.()
    void recoverPlans(id).catch(() => logger.warn("Falha ao retomar preparação do Maddox"))
}

export async function recoverPlans(id?: string) {
    await dbConnect()
    const sealed = await MaddoxInterviewModel.find({ kind: "scenario", status: "done", scenarioCommit: { $exists: true }, ...(id ? { campaignId: id } : {}) }).select("campaignId").lean()
    const filter = { status: "lobby" as const, "plan.revision": { $exists: true }, "plan.current": { $exists: false }, ...(id ? { _id: id } : {}) }
    const waiting = await MaddoxCampaignModel.find(filter).select("_id").lean()
    for (const campaignId of new Set([...sealed.map(row => String(row.campaignId)), ...waiting.map(row => String(row._id))])) {
        try { await confirmPending(campaignId) }
        catch { logger.warn("Falha ao recuperar confirmação de cenário do Maddox") }
    }
    const { processPlans } = await import("./worker")
    return processPlans(id)
}
