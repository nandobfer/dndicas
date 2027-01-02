import { afterAll, beforeAll, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import { ai, part, resetStructurer, story } from "../campaigns/structure/mocks"
import { MaddoxCampaignModel, MaddoxCampaignMemberModel } from "@/features/maddox/models"
import { runs, versions, entities } from "@/features/maddox/models/maddox-plan"
import { command, confirmPending, recoverPlans, project, revised } from "@/features/maddox/server/plan/service"
import { checkPublicText, consult, narrative } from "@/features/maddox/server/plan/context"
import { enqueueMaddoxJob } from "@/features/maddox/server/game-live"
import { validatePlan } from "@/features/maddox/server/plan/validation"

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(), AcaoAuditoria: { ATUALIZAR: "update" } }))
vi.mock("@/features/maddox/server/campaigns", () => ({
    changed: vi.fn(async () => {}),
    loadMembership: async (id: string) => ({ campaign: await MaddoxCampaignModel.findById(id).lean(), member: { status: "joined" } }),
}))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: vi.fn(), requirePermissions: vi.fn() }))
vi.mock("@/features/maddox/server/settings", () => ({ loadMaddoxSettings: async () => ({ settings: { enabled: true } }) }))
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../campaigns/structure/mocks")).structurer)
vi.mock("@/lib/ai/stream", async () => ({ generateAiText: async (input: Parameters<typeof ai.generate>[0] & { dispatch: () => Promise<void> }) => {
    await input.dispatch()
    return ai.generate(input)
} }))

let mongo: MongoMemoryServer
beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri())
})
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop() })

it("aplica uma versão e um mundo privados, preserva a abertura e não repete a preparação", async () => {
    resetStructurer()
    ai.answers.check = () => ({compatible:true, correction:""})
    const conflict = "Duas facções disputam o abastecimento de água de Ravena."
    const agreement = "Investigação e negociação, sem combate obrigatório."
    ai.answers.foundation = prompt => {
        const base = story.foundation!(prompt) as { story: object }
        return { ...base, story: { ...base.story, premise: [part("Falta água.", [], true)], conflict: [part(conflict, [], true)] } }
    }
    const revision = crypto.randomUUID()
    const ownerId = String(new mongoose.Types.ObjectId())
    const c = await MaddoxCampaignModel.create({ name: "Ravena", ownerId, status: "lobby", rigor: "equilibrado", setting: conflict, openingSituation: "A ponte de Ravena caiu.", scenarioInterview: {status:"done"}, plan: { revision, source: "cenário", confirmed: Date.now(), agreements: [agreement] } })
    const id = String(c._id)
    await MaddoxCampaignMemberModel.create({ campaignId: c._id, userId: ownerId, role: "owner", status: "joined" })
    await confirmPending(id)
    await Promise.all([recoverPlans(id), recoverPlans(id)])
    const run = await runs().findOne({ _id: revision })
    expect({ failure: run?.failure, stage: run?.progress.stage, state: run?.state }).toMatchObject({ state: "ready" })
    expect(await versions().countDocuments({ campaignId: id })).toBe(1)
    expect(await entities().countDocuments({ campaignId: id })).toBeGreaterThan(0)
    const applied = (await MaddoxCampaignModel.findById(id).lean())!
    const opening = await narrative(applied)
    expect(opening).toMatchObject({ conflict, agreements: [agreement], chapter: { title: "Chegada" } })
    expect(JSON.stringify(opening)).not.toContain("A cripta")
    expect(applied.chapters).toHaveLength(0)
    expect(() => validatePlan(run!.candidate!, { ...applied, rigor: "narrativo" })).toThrow()
    expect(() => validatePlan(run!.candidate!.filter(item => item.kind !== "milestone"), applied)).toThrow()
    expect(() => validatePlan(run!.candidate!.filter(item => item.kind !== "location"), applied)).toThrow()
    expect(() => validatePlan(run!.candidate!, { ...applied, startingLevel: 9 })).toThrow()
    expect(run?.spent).toMatchObject({ calls: 0 })
    expect(ai.generate.mock.calls[0]![0].prompt).toContain(agreement)
    const calls = ai.generate.mock.calls.length
    await recoverPlans(id)
    expect(ai.generate).toHaveBeenCalledTimes(calls)
    // Queda entre a ativação e a notificação de prontidão.
    await runs().updateOne({ _id: revision }, { $set: { state: "applying", claim: "expirada", until: 1 } })
    const worldCount = await entities().countDocuments({ campaignId: id })
    await recoverPlans(id)
    expect(await runs().findOne({ _id: revision })).toMatchObject({ state: "ready" })
    expect(await entities().countDocuments({ campaignId: id })).toBe(worldCount)
    expect(ai.generate).toHaveBeenCalledTimes(calls)
    await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { status: "active", "turn.number": 1 } })
    const meta = { kind: "narration" as const, turnNumber: 1, round: 0, plan: { version: revision, marks: [], reached: [] } }
    let checked = false
    await enqueueMaddoxJob(id, "consulta", async ({ jobId }) => {
        const context = { campaignId: c._id, jobId, turnNumber: 1 }
        expect(await consult(context, false, 0)).toMatchObject({ conflict })
        expect(JSON.stringify(await consult(context, true, 0))).toContain("Mira")
        expect(JSON.stringify(await consult({ ...context, personal: true }, true, 0))).not.toContain("Mira")
        await expect(consult({ ...context, turnNumber: 2 }, false, 0)).rejects.toThrow()
        meta.plan.version = crypto.randomUUID()
        await expect(consult(context, true, 0)).rejects.toThrow()
        checked = true
    }, meta)
    expect(checked).toBe(true)
    await expect(consult({ campaignId: c._id, jobId: "encerrado", turnNumber: 1 }, false, 0)).rejects.toThrow()
    expect(() => checkPublicText(JSON.stringify(opening), revision)).toThrow()
})

async function pending(preference?: string) {
    const ownerId = String(new mongoose.Types.ObjectId())
    const plan = revised({ revision: "", source: "entrevista", confirmed: 0, agreements: ["privado"], preference })
    const c = await MaddoxCampaignModel.create({ name: "Teste", ownerId, status: "lobby", rigor: "narrativo", setting: "Mar", openingSituation: "Cais", scenarioInterview: {status:"done"}, plan })
    const id = String(c._id)
    await confirmPending(id)
    return { id, ownerId, plan, revision: plan.revision }
}

it("retoma posse vencida sem reenviar chamada incerta, mesmo com consultas concorrentes", async () => {
    const { id, ownerId, plan, revision } = await pending()
    await runs().updateOne({ _id: revision }, { $set: { state: "running", claim: "antiga", until: 1, sending: ["chamada"] } })
    const calls = ai.generate.mock.calls.length
    await Promise.all([recoverPlans(id), recoverPlans(id)])
    const run = await runs().findOne({ _id: revision })
    expect(run).toMatchObject({ state: "failed", failure: "interrupted" })
    expect(project(plan, run, true)).toMatchObject({ uncertain: true, retry: true })
    expect(project(plan, run, false)).not.toHaveProperty("retry")
    await expect(command(id, ownerId, { revision })).rejects.toMatchObject({ status: 409 })
    await expect(command(id, "outro", { revision, confirmCharge: true })).rejects.toMatchObject({ status: 403 })
    await expect(command(id, ownerId, { revision, confirmCharge: true })).resolves.toEqual({ accepted: true })
    // Sem vínculo ativo a autorização da execução deve falhar antes da geração.
    await vi.waitFor(async () => expect(await runs().findOne({ _id: revision })).toMatchObject({ failure: "access" }))
    expect(ai.generate).toHaveBeenCalledTimes(calls)
})

it("só o dono responde uma vez e a revisão antiga não pode ser ativada", async () => {
    const { id, plan, revision, ownerId } = await pending("tom")
    const run = await runs().findOne({ _id: revision })
    expect(project(plan,run,false)).not.toHaveProperty("question")
    expect(project(plan,run,true).question).toContain("tom")
    expect(JSON.stringify(project(plan,run,true))).not.toContain("privado")
    const answer = { revision, answer: "Leve" }
    await expect(command(id,"visitante",answer)).rejects.toMatchObject({status:403})
    await command(id,ownerId,answer)
    await expect(command(id,ownerId,answer)).rejects.toMatchObject({status:409})
    expect(await runs().findOne({_id: revision})).toMatchObject({ state: "superseded" })
    await vi.waitFor(async () => expect(await runs().findOne({campaignId:id, failure:"access"})).toBeTruthy())
    expect(await versions().countDocuments({campaignId:id})).toBe(0)
})

it("não aplica uma resposta tardia de uma revisão substituída", async () => {
    resetStructurer()
    const { id, ownerId, plan, revision } = await pending()
    await MaddoxCampaignMemberModel.create({ campaignId: id, userId: ownerId, role: "owner", status: "joined" })
    const replacement = revised(plan)
    ai.before = async () => {
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { plan: replacement } })
    }
    await recoverPlans(id)
    expect(await runs().findOne({ _id: revision })).toMatchObject({ state: "superseded" })
    expect(await versions().countDocuments({ campaignId: id })).toBe(0)
    expect((await MaddoxCampaignModel.findById(id).lean())?.plan?.current).toBeUndefined()
})
