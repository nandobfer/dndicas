import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { resolveAccess, requirePermissions } from "@/features/perfix/server/access"
import { structureStages } from "@/features/campaigns/models/structure"
import { instance } from "@/features/campaigns/server/materials/uploads"
import { runStarted, runEnded, countResume } from "@/features/campaigns/server/preparation-telemetry"
import { backoff, failureOf, free, LEASE, leased, LostLease, StageError, type Job } from "@/features/campaigns/server/structure/job"
import { generate, newId } from "@/features/campaigns/server/structure/stages"
import { roundSpent } from "@/features/campaigns/server/structure/costs"
import { mergeStructure } from "@/features/campaigns/structure/merge"
import { isSheet } from "@/features/campaigns/structure/constants"
import { MADDOX_PLAY_PERMISSION } from "../../constants"
import { MaddoxCampaignMemberModel, MaddoxCampaignModel, type IMaddoxCampaign } from "../../models"
import { entities, runs, versions, type PlanRun } from "../../models/maddox-plan"
import { changed } from "../campaigns"
import { loadMaddoxSettings } from "../settings"
import { auditPlan } from "./service"
import { reviewAgreements, validatePlan } from "./validation"
import { measurePlan } from "./telemetry"

export async function authorized(campaignId: string, ownerId: string) {
    if (!await MaddoxCampaignMemberModel.exists({ campaignId, userId: ownerId, role: "owner", status: "joined" })) return false
    try {
        requirePermissions(await resolveAccess(ownerId), MADDOX_PLAY_PERMISSION)
        return true
    } catch { return false }
}

export async function processPlans(id?: string) {
    const now = Date.now()
    const eligible = { instance: instance(), ...(id ? { campaignId: id } : {}), state: { $in: ["queued","running","applying","validating"] as PlanRun["state"][] }, ...free(now) }
    const waiting = await runs().find(eligible, { projection: { _id: 1 } }).toArray()
    for (const { _id } of waiting) {
        const claim = randomUUID()
        const run = await runs().findOneAndUpdate({ ...eligible, _id }, { $set: { claim, until: Date.now()+LEASE, state: "running" } }, { returnDocument: "before" })
        if (!run) continue
        await leased(() => runs().updateOne({ _id, claim }, { $set: { until: Date.now()+LEASE } }),
            signal => processRun(run, claim, signal))
    }
    return `${waiting.length} preparação(ões) verificadas`
}

async function processRun(run: PlanRun, claim: string, signal: AbortSignal) {
    const { _id, campaignId, ownerId } = run
    const started = Date.now()
    const scope = { _id: new Types.ObjectId(campaignId), ownerId, "plan.revision": _id, "scenarioInterview.status": "done", status: "lobby" }
    const owned = () => ({ _id, claim, until: { $gt: Date.now() }, state: { $ne: "superseded" as const } })
    const owns = async () => !signal.aborted && !!await runs().findOne(owned(), { projection: { _id: 1 } }) && !!await MaddoxCampaignModel.exists(scope)
    const notify = () => changed(scope._id).catch(() => undefined)
    let lastStage = ""
    const save = async (set: Partial<PlanRun>, release = false) => {
        const result = await runs().updateOne(owned(), { $set: { ...set, updatedAt: Date.now() },
            ...(release ? { $unset: { claim: 1, until: 1 }, $inc: { elapsed: Date.now()-started } } : {}) })
        if (!result.matchedCount) throw new LostLease()
        if (release || set.state || (set.progress && lastStage !== set.progress.stage)) {
            lastStage = set.progress?.stage ?? ""
            await notify()
        }
    }
    let limit = 1
    try {
        const c = await MaddoxCampaignModel.findOne(scope).lean<IMaddoxCampaign>()
        if (!c?.plan || c.plan.pending) return await save({ state: "superseded" }, true)
        if (run.claim) {
            countResume("structure.run", "interrupted")
            measurePlan("recovered")
        }
        await runStarted("structure.run", run, { round: 1, since: run.startedAt }, metered => save({ metered }))
        if (run.sending.length) {
            const cached = await structureStages().find({ _id: { $in: run.sending }, output: { $ne: null } }).toArray()
            if (cached.length !== run.sending.length) throw new StageError("interrupted", true)
            await save({ sending: [] })
        }
        if (!await authorized(campaignId, ownerId)) throw new StageError("access", true)
        const { settings: maddox } = await loadMaddoxSettings()
        const base = maddox.preparation ?? (await loadCampaignStructurer()).settings
        if (!maddox.enabled || !(await structurerAvailability(base)).available) throw new StageError("unavailable", true)
        limit = base.attempts
        const instructions = `${base.structurer.instructions}
Maddox v1. A entrevista é vinculante. Preserve conflitos, restrições, abertura e acordos. Invente apenas o que falta, diferenciando sugestões. Crie premissa, conflito, arcos, capítulos sem sessões e possíveis desfechos. Cada capítulo precisa de marcos com condições, caminhos alternativos e consequências. Respeite o nível inicial e a progressão. Sem ficha, não atribua níveis. Nunca imponha um caminho.${run.corrections ? ` Revisão ${run.corrections}: confira todos esses requisitos e repare lacunas.` : ""}`
        const settings = { ...base, structurer: { ...base.structurer, instructions: run.correction ? `${instructions}\nCorreção da conferência anterior: ${run.correction}` : instructions } }
        const job: Job = {
            doc: { ...run, state: "running" }, settings, signal, claim,
            adapter: {
                interview: c.plan.source,
                save: async ({ progress, budget }) => { await save({ ...(progress && { progress }), ...(budget && { budget }) }) },
                stage: {
                    campaignId: `maddox-v1-${campaignId}`, ownerId, settings, signal, origin: "campaign-structure",
                    round: `${_id}:${run.corrections ?? 0}`,
                    owns, authorize: () => authorized(campaignId, ownerId),
                    keyOf: (stage, hash) => `maddox:${_id}:1:${stage}:${hash}:${claim}`,
                    settled: async () => {
                        if (!await owns()) throw new LostLease()
                        await save({ attempts: 0 })
                    },
                    dispatching: async id => {
                        if (!await owns() || !(await runs().updateOne({ ...owned(), sending: { $ne: id } }, { $addToSet: { sending: id } })).matchedCount) throw new LostLease()
                    },
                    received: async id => { await runs().updateOne(owned(), { $pull: { sending: id } }) },
                },
            },
        }
        let candidate = run.candidate
        if (!candidate) {
            const { drafts, settle, gaps } = await generate(job)
            const settled = settle(mergeStructure([], drafts, draft => draft.id ?? newId(draft.kind)))
            candidate = settled.items
            if (gaps.length || settled.missing.length) {
                await runs().updateOne(owned(), { $inc: { corrections: 1 } })
                throw new StageError("invalid")
            }
            await save({ state: "validating", candidate })
        }
        const reject = async (correction: string): Promise<never> => {
            await runs().updateOne(owned(), { $unset: { candidate: 1, reviewed: 1 }, $set: { correction }, $inc: { corrections: 1 } })
            throw new StageError("invalid")
        }
        let content
        try { content = validatePlan(candidate, c) }
        catch {
            return await reject("Verifique referências, premissa, conflito, desfechos, arcos, participantes, níveis e marcos com escolhas e consequências.")
        }
        if (!run.reviewed) {
            const correction = await reviewAgreements(job, candidate)
            if (correction) return await reject(correction)
            await save({ reviewed: true })
        }
        await save({ state: "applying" })
        if (!await owns() || !await authorized(campaignId, ownerId)) throw new StageError("access", true)
        for (const item of candidate.filter(i => isSheet(i.kind))) {
            const key = { _id: `${_id}:${item.id}`, version: _id, campaignId }
            await entities().updateOne(key, { $setOnInsert: { ...key, item } }, { upsert: true })
        }
        const p = c.plan
        const provenance = candidate.filter(item => !isSheet(item.kind)).map(({ id, kind, section, machine }) => ({
            id, kind, section, segments: machine.segments, conditions: machine.conditions, choices: machine.choices, consequences: machine.consequences,
        }))
        await versions().updateOne({ _id, campaignId }, { $setOnInsert: { _id, campaignId, content, provenance, source: p.source, opening: c.openingSituation, agreements: [...p.agreements, ...(p.answer ? [`${p.preference}: ${p.answer}`] : [])] } }, { upsert: true })
        if (!await owns()) throw new LostLease()
        if (!await authorized(campaignId, ownerId)) throw new StageError("access", true)
        const activated = await MaddoxCampaignModel.updateOne(scope, { $set: { "plan.original": _id, "plan.current": _id } })
        if (!activated.matchedCount) throw new LostLease()
        const completed = Date.now()
        const spent = await roundSpent("campaign-structure", `maddox-v1-${campaignId}`, 1, _id)
        await save({ state: "ready", completed, spent }, true)
        const work = (run.elapsed ?? 0) + completed - started
        const first = await MaddoxCampaignModel.updateOne({ _id: c._id, "plan.source": p.source, "scenarioInterview.applied": { $ne: true } }, { $set: { "scenarioInterview.applied": true } }, { timestamps: false })
        if (first.modifiedCount) {
            const total = completed - (c.scenarioInterview.completedAt?.getTime() ?? run.startedAt)
            measurePlan("applied")
            measurePlan("total_ms", total)
            measurePlan("work_ms", work)
            measurePlan("wait_ms", Math.max(0, total-work))
        }
        runEnded("structure.run", run, "ok")
        await auditPlan(ownerId, campaignId, _id, "maddox.plan.applied")
    } catch (error) {
        const current = await runs().findOne(owned())
        if (!current) return
        if (!await MaddoxCampaignModel.exists(scope)) return save({ state: "superseded" }, true)
        const { code, final } = current.sending.length ? new StageError("interrupted", true) : failureOf(error)
        const attempts = code === "invalid" && current.corrections !== run.corrections ? current.corrections! : current.attempts + 1
        if (!final && attempts < limit) return save({ state: "queued", attempts, next: Date.now()+backoff(attempts) }, true)
        await save({ state: "failed", attempts, failure: code }, true)
        measurePlan("failed")
        runEnded("structure.run", run, "error", code)
    }
}
