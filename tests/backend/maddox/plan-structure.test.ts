import { afterAll, beforeAll, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { AccessRole, RoleHierarchy } from "@/features/perfix/server/models"
import * as access from "@/features/perfix/server/access"
import { ai, calls as stages, part, resetStructurer, story } from "../campaigns/structure/mocks"
import { measurePlan } from "@/features/maddox/server/plan/telemetry"
import { MaddoxCampaignModel, MaddoxCampaignMemberModel } from "@/features/maddox/models"
import { runs, versions, entities } from "@/features/maddox/models/maddox-plan"
import { command, confirmPending, recoverPlans, project, revised } from "@/features/maddox/server/plan/service"
import { checkPublicText, consult, narrative, publicationReview } from "@/features/maddox/server/plan/context"
import { enqueueMaddoxJob } from "@/features/maddox/server/game-live"
import { validatePlan } from "@/features/maddox/server/plan/validation"

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(), AcaoAuditoria: { ATUALIZAR: "update" } }))
vi.mock("@/features/maddox/server/campaigns", () => ({
    changed: vi.fn(async () => {}),
    loadMembership: async (id: string) => ({ campaign: await MaddoxCampaignModel.findById(id).lean(), member: { status: "joined" } }),
}))
vi.mock("@/features/auth/auth-options", () => ({ authOptions: {} }))
vi.mock("@/features/maddox/server/plan/telemetry", () => ({ measurePlan: vi.fn() }))
vi.mock("@/features/maddox/server/settings", () => ({ loadMaddoxSettings: async () => ({ settings: { enabled: true } }) }))
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../campaigns/structure/mocks")).structurer)
vi.mock("@/lib/ai/stream", async () => ({ generateAiText: async (input: Parameters<typeof ai.generate>[0] & { dispatch: () => Promise<void> }) => {
    await input.dispatch()
    return ai.generate(input)
} }))

let mongo: MongoMemoryReplSet
let role: string
async function owner() {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection.collection("users").insertOne({ _id, username: String(_id), email: `${_id}@example.com`, status: "active", deleted: false, roles: [role] })
    return String(_id)
}
beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(mongo.getUri())
    await RoleHierarchy.create({ _id: "global" })
    role = String((await AccessRole.create({ slug: "jogador", nome: "Jogador", permissoes: ["maddox.play"] }))._id)
})
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop() })

it("aplica uma versão e um mundo privados, preserva a abertura e não repete a preparação", async () => {
    resetStructurer()
    ai.answers.check = () => ({compatible:true, correction:""})
    const conflict = "Duas facções disputam o abastecimento de água de Ravena."
    const agreement = "Investigação e negociação, sem combate obrigatório."
    ai.answers.outline = prompt => {
        const outline = story.outline!(prompt) as { arcs: {text: ReturnType<typeof part>[]}[]; chapters: {text: ReturnType<typeof part>[]}[] }
        for (const row of [outline.arcs[0]!, outline.chapters[0]!]) row.text.push(part("Negociar.", ["E3"]))
        return outline
    }
    ai.answers.cast = prompt => {
        const cast = story.cast!(prompt) as { sheets: { motivation: ReturnType<typeof part> | null }[] }
        cast.sheets[1]!.motivation = part("Buscar um acordo.", ["E3"])
        return cast
    }
    ai.answers.foundation = prompt => {
        const base = story.foundation!(prompt) as { story: object }
        return { ...base, story: { ...base.story, premise: [part("Falta água.", [], true)], conflict: [part(conflict, [], true)] } }
    }
    const revision = crypto.randomUUID()
    const ownerId = await owner()
    const c = await MaddoxCampaignModel.create({ name: "Ravena", ownerId, status: "lobby", rigor: "equilibrado", setting: conflict, openingSituation: "A ponte de Ravena caiu.", scenarioInterview: {status:"done"}, plan: { revision, source: "cenário", confirmed: Date.now(), agreements: [agreement] } })
    const id = String(c._id)
    await MaddoxCampaignMemberModel.create({ campaignId: c._id, userId: ownerId, role: "owner", status: "joined" })
    await confirmPending(id)
    await Promise.all([recoverPlans(id), recoverPlans(id)])
    const run = await runs().findOne({ _id: revision })
    expect({ failure: run?.failure, stage: run?.progress.stage, state: run?.state }).toMatchObject({ state: "ready" })
    expect(await versions().countDocuments({ campaignId: id })).toBe(1)
    const provenance = (await versions().findOne({ _id: revision }))!.provenance!
    for (const kind of ["arc", "chapter"]) {
        const segments = provenance.find(item => item.kind === kind)!.segments
        expect(segments[0]).toMatchObject({ origin: "ai" })
        expect(segments[0]).not.toHaveProperty("interviewRefs")
        expect(segments[1]).toMatchObject({ origin: "master", interviewRefs: [{ interview: "cenário", revision, code: "E3", quote: agreement }] })
    }
    expect(await entities().countDocuments({ campaignId: id })).toBeGreaterThan(0)
    const mira = await entities().findOne({ campaignId: id, "item.machine.title": "Mira" })
    expect(mira?.item.machine.motivation?.interviewRefs).toEqual([{ interview: "cenário", revision, code: "E3", quote: agreement }])
    const applied = (await MaddoxCampaignModel.findById(id).lean())!
    const opening = await narrative(applied)
    expect(opening).toMatchObject({ conflict, agreements: [agreement], chapter: { title: "Chegada" } })
    expect(JSON.stringify(opening)).not.toContain("A cripta")
    const review = await publicationReview(id, revision, opening, {}, vi.fn().mockResolvedValueOnce("LIBERAR talvez").mockRejectedValueOnce(new Error("erro privado")))
    await expect(review("texto")).rejects.toThrow(/sigilo/)
    await expect(review("texto")).rejects.toThrow(/sigilo/)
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

it.each(["automática", "confirmada"])("retomada %s preserva a fundação, revalida a autoridade e soma o trabalho substituído", async mode => {
    resetStructurer()
    ai.generate.mockClear()
    vi.mocked(measurePlan).mockClear()
    const { id, ownerId, revision } = await pending("tom")
    await confirmPending(id)
    const origin = Date.now()-180000
    await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "scenarioInterview.completedAt": new Date(origin) } })
    await runs().updateOne({ _id: revision }, { $set: { state: "running", startedAt: origin, claim: "expirada",
        workingSince: origin, updatedAt: origin+40000, until: origin+100000, next: 0 } })
    const resumed = vi.spyOn(Date, "now").mockReturnValue(origin+120000)
    try {
        // Dois recuperadores veem a queda; a nova posse sem vínculo termina em falha de acesso.
        const { processPlans } = await import("@/features/maddox/server/plan/worker")
        await Promise.all([processPlans(id), processPlans(id)])
        expect(await runs().findOne({ _id: revision })).toMatchObject({ elapsed: 40000, failure: "access" })
    } finally { resumed.mockRestore() }
    await runs().updateOne({ _id: revision }, { $set: { state: "awaiting-preference" } })
    await MaddoxCampaignMemberModel.create({ campaignId: id, userId: ownerId, role: "owner", status: "joined" })
    ai.answers.check = () => ({ compatible: true, correction: "" })
    ai.answers.foundation = prompt => {
        const base = story.foundation!(prompt) as { story: object }
        return { ...base, story: { ...base.story, premise: [part("Seca.", [], true)], conflict: [part("Disputa.", [], true)] } }
    }
    ai.answers.outline = prompt => {
        const outline = story.outline!(prompt) as { chapters: { from: number | null; to: number | null }[] }
        for (const row of outline.chapters) row.from = row.to = null
        return outline
    }
    ai.before = stage => { if (stage === "cast") throw new Error("queda") }
    await command(id, ownerId, { revision, answer: "Leve" })
    const key = { campaignId: id, _id: { $ne: revision } }
    await vi.waitFor(async () => expect(await runs().findOne(key)).toMatchObject({ failure: "interrupted" }))
    ai.before = null
    const budget = (await runs().findOne(key))!.budget!
    if (mode === "automática") {
        ai.settings.structurer.instructions = "X".repeat(budget.total)
        ai.settings.structurer.model = "menor"
        ai.window = 1000
    } else ai.settings.structurer.instructions = "Instruções novas"
    const collection = versions()
    const write = collection.updateOne.bind(collection)
    const spy = vi.spyOn(collection, "updateOne").mockImplementationOnce(async (...args) => {
        const result = await write(...args)
        await MaddoxCampaignMemberModel.deleteOne({ campaignId: id })
        return result
    })
    const current = (await runs().findOne(key))!._id
    if (mode === "automática") {
        // Estado de queda entre a fundação aceita e o despacho do elenco.
        await runs().updateOne(key, { $set: { state: "running", claim: "expirada", until: 1, sending: [] }, $unset: { failure: 1 } })
        await recoverPlans(id)
    } else await command(id, ownerId, { revision: current, confirmCharge: true })
    await vi.waitFor(async () => expect(await runs().findOne(key)).toMatchObject({ failure: "access" }))
    spy.mockRestore()
    expect((await runs().findOne(key))!.budget).toEqual(budget)
    expect(stages().filter(s => s === "foundation")).toHaveLength(1)
    expect((await MaddoxCampaignModel.findById(id).lean())?.plan?.current).toBeUndefined()
    await MaddoxCampaignMemberModel.create({ campaignId: id, userId: ownerId, role: "owner", status: "joined" })
    const transaction = access.authorityTransaction
    const revoke = vi.spyOn(access, "authorityTransaction").mockImplementationOnce(async (initial, keys, activate) => {
        // A leitura final fora da transação ainda autorizava. A revogação ganha a escrita no fence.
        await transaction(initial, keys, async (_, session) => {
            await mongoose.connection.collection("users").updateOne({ _id: new mongoose.Types.ObjectId(ownerId) }, { $set: { roles: [] } }, { session })
        })
        return transaction(initial, keys, activate)
    })
    await command(id, ownerId, { revision: current })
    await vi.waitFor(async () => expect(await runs().findOne(key)).toMatchObject({ failure: "access" }))
    expect(revoke).toHaveBeenCalledOnce()
    revoke.mockRestore()
    expect((await MaddoxCampaignModel.findById(id).lean())?.plan?.current).toBeUndefined()
    await mongoose.connection.collection("users").updateOne({ _id: new mongoose.Types.ObjectId(ownerId) }, { $set: { roles: [role] } })
    // A primeira revisão estava em execução quando a segunda tomou seu lugar.
    const start = (await runs().findOne(key))!.startedAt
    await runs().updateOne({ _id: revision }, { $set: { workingSince: start-30000, until: start+30000 } })
    await runs().updateOne({ _id: current }, { $set: { elapsed: 0 } })
    const clock = vi.spyOn(Date, "now").mockReturnValue(start+60000)
    ai.before = null
    const claim = vi.spyOn(access, "authorityTransaction").mockImplementationOnce(async (initial, keys, activate) => {
        clock.mockReturnValue(start+90000)
        return transaction(initial, keys, activate)
    })
    await command(id, ownerId, { revision: current })
    await vi.waitFor(() => expect(measurePlan).toHaveBeenCalledWith("applied"))
    clock.mockRestore()
    claim.mockRestore()
    expect(measurePlan).toHaveBeenCalledWith("work_ms", 100000)
    expect(measurePlan).toHaveBeenCalledWith("wait_ms", start+90000-origin-100000)
    expect(vi.mocked(measurePlan).mock.calls.map(([signal]) => signal).filter(s => ["confirmed", "applied"].includes(s))).toEqual(["confirmed", "applied"])
})

async function pending(preference?: string) {
    const ownerId = await owner()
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
