import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { CoherenceDto, SimulationDto } from "@/features/campaigns/coherence/dto"
import type { Hypothesis } from "@/features/campaigns/coherence/types"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { coherenceChecks, coherenceDecisions, coherenceReadings, coherenceRuns, simulations } from "@/features/campaigns/models/coherence"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { reconcileApplications, reconcileGuards, reconcileItems, reconcileRequests, reconcileRuns } from "@/features/campaigns/models/reconcile"
import { sessionBlocks } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import type { ReconcileDto } from "@/features/campaigns/reconcile/dto"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { recoverCoherence } from "@/features/campaigns/server/coherence/recovery"
import { coherenceRoute } from "@/features/campaigns/server/coherence/route"
import { holdCoherenceWorker } from "@/features/campaigns/server/coherence/wake"
import { sweepCoherence } from "@/features/campaigns/server/coherence/worker"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { reconcileRoute } from "@/features/campaigns/server/reconcile/route"
import { holdReconcileWorker } from "@/features/campaigns/server/reconcile/wake"
import { sweepReconcile } from "@/features/campaigns/server/reconcile/worker"
import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { resetChapters } from "../chapters/mocks"
import { add, P, plan } from "../plan/build"
import type { AskedItem } from "../reconcile/mocks"
import { addEntry, caller, editEntry, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"
import { agent, ai, calls, promptsOf, proposer } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
const api = caller("coherence", coherenceRoute as unknown as Handler)
const adjust = caller("reconcile", reconcileRoute as unknown as Handler)
const T = 1_700_000_000_000
const ids = { mira: "", tobias: "", cult: "", quest: "" }

const script = <K extends PrepBlock["content"]["kind"]>(name: string, scene: string, kind: K, content: object, over: Partial<PrepBlock> = {}) => {
    const { id, ...block } = { id: P(name), sessionId: P("Noite 1"), sceneId: P(scene), order: 0, content: { ...emptyBlock(kind, name), ...content }, trace: [], alerts: [], edited: false, locked: false, removed: false, suggestion: null, revision: 1, ...over } as PrepBlock
    return { _id: id, campaignId: world.id, updatedAt: T, ...block }
}
const ref = (id: string) => ({ type: "entry" as const, id })

beforeEach(async () => {
    resetChapters()
    ai.answers = {}
    ai.before = null
    for (const hold of [holdAnalysisWorker, holdDivergenceWorker, holdReconcileWorker, holdCoherenceWorker]) hold(true)
    await Promise.all([coherenceRuns(), coherenceChecks(), coherenceReadings(), coherenceDecisions(), simulations(), reconcileRuns(), reconcileItems(), reconcileGuards(), reconcileApplications(), reconcileRequests(), sessionBlocks(), structureStages()].map((rows) => rows.deleteMany({} as never)))
    await Promise.all([AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), JournalEntries.deleteMany({})])
    ids.cult = (await addEntry({ kind: "faction", title: "Culto da Lua" })).id
    ids.mira = (await addEntry({ kind: "npc", title: "Mira", status: "alive", relations: [{ entryId: ids.cult, label: "espiã em" }] })).id
    ids.tobias = (await addEntry({ kind: "npc", title: "Tobias" })).id
    ids.quest = (await addEntry({ kind: "quest", title: "Achar o selo", status: "active", relations: [{ entryId: ids.mira, label: "depende de" }] })).id
    const prepared = { status: "prepared" as const }
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, prepared), add("Noite 1", "session", "A cripta", prepared), add("Taverna", "scene", "Noite 1", { ...prepared, summary: "O grupo procura o selo." }), add("Mercado", "scene", "Noite 1", prepared)), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    await sessionBlocks().insertMany([
        script("O selo", "Taverna", "clue", { important: true, truth: "O selo é falso.", ways: [{ id: P("forma"), text: "Mira conta ao grupo.", source: ref(ids.mira), sceneId: null }] }),
        script("Informante", "Taverna", "npc", { ref: ref(ids.mira), play: "Mira fala baixo e olha a porta." }),
        script("Vendedor", "Mercado", "npc", { ref: ref(ids.tobias), play: "Tobias vende velas." }),
    ])
})

type Reply = CoherenceDto & SimulationDto & { code: string; message: string }
const load = () => read(api("")) as Promise<CoherenceDto>
const area = () => read(api("simulation")) as Promise<SimulationDto>
const post = (path: string, data: unknown = {}, status = 200, over: object = {}) => read(api(path, "POST", data, over), status) as Promise<Reply>
const kill = async (status: string | null = "dead") => {
    const now = (await JournalEntries.findById(ids.mira).lean())!
    await editEntry(ids.mira, now.revision, { title: "Mira", body: now.draft.body, status, relations: [{ entryId: ids.cult, label: "espiã em" }] })
}
const death = (): Hypothesis => ({ type: "being", entryId: ids.mira, status: "dead" })
const suppose = async (hypothesis: Hypothesis = death(), status = 200, over: object = {}) => read(api("simulation", "PUT", { hypothesis, context: "" }, { rev: (await area()).revision, ...over }), status) as Promise<Reply>
const leave = async (rev: number, status = 200) => read(api("simulation", "DELETE", undefined, { rev }), status) as Promise<Reply>
const find = (dto: CoherenceDto, kind: string) => dto.findings.find((row) => row.kind === kind)!
const ignore = async (kind: string, reason = "É de propósito.", status = 200, over: object = {}) => {
    const { key, stamp, revision } = find(await load(), kind)
    return post("decide", { ignore: true, key, stamp, revision, reason, ...over }, status)
}
const analyze = async (path = "analyze", status = 202, over: object = {}) => post(path, {}, status, { rev: (await load()).run.revision, ...over })
const sweep = async () => {
    await coherenceRuns().updateMany({}, { $set: { next: 0 } })
    await sweepCoherence({ schedule: false })
    return load()
}
const OWN = /^campaign_(coherence_|simulations)/
/** Todo o banco, menos o que é da própria verificação. */
async function snapshot() {
    const names = (await mongoose.connection.db!.listCollections().toArray()).map((row) => row.name).filter((name) => !OWN.test(name) && !/audit/i.test(name)).sort()
    return JSON.stringify(await Promise.all(names.map(async (name) => [name, await mongoose.connection.collection(name).find({}).sort({ _id: 1 }).toArray()])))
}

describe("acesso", () => {
    it("é só do mestre; `*`, ex-membro, outro mestre e simulação de outro usuário não abrem", async () => {
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        const attempts: [string, string][] = [["", "GET"], ["simulation", "GET"], ["simulation", "PUT"], ["simulation", "DELETE"], ["simulation/analyze", "POST"], ...["check", "decide", "forward", "analyze", "stop"].map((path): [string, string] => [path, "POST"])]
        for (const [path, method] of attempts) {
            const data = method === "GET" || method === "DELETE" ? undefined : {}
            await read(api(path, method, data, { as: U.A }), 403)
            await read(api(path, method, data, { as: U.B }), 404)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, data, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, data), 404)
            state.realUserId = undefined
        }
        await read(api("constructor"), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load()).toMatchObject({ canEdit: false })
        for (const path of ["check", "analyze"]) expect((await post(path, {}, 409, { rev: 0 })).code).toBe("ARCHIVED")
    })

    it("aviso e auditoria não levam texto, e só o mestre é avisado", async () => {
        await kill()
        vi.clearAllMocks()
        await post("check")
        await ignore("clue", "A Mira volta como fantasma.")
        await suppose({ type: "being", entryId: ids.tobias, status: "dead" })
        const events = publish.mock.calls.filter(([, name]) => name === "campaigns.coherence.changed")
        expect(events).toHaveLength(3)
        for (const [channels, , payload] of events) expect([channels, payload]).toEqual([[expect.stringContaining(U.gm)], { campaignId: world.id }])
        expect(JSON.stringify([publish.mock.calls, audit.mock.calls, await AuditLog.find({}).lean()])).not.toMatch(/fantasma|Tobias/)
    })
})

describe("achados", () => {
    it("campanha sem nada preparado não tem achados", async () => {
        await CampaignPlans.deleteMany({})
        await sessionBlocks().deleteMany({})
        expect(await load()).toMatchObject({ findings: [], run: { state: "idle", revision: 0 }, checked: null })
    })

    it("cada achado leva as provas, o destino de cada trecho e os envolvidos", async () => {
        expect((await load()).findings.filter((row) => row.nature === "contradiction")).toEqual([])
        await kill()
        const dto = await load()
        expect(dto.findings.map((row) => row.kind)).toEqual(expect.arrayContaining(["clue", "unavailable"]))
        const clue = find(dto, "clue")
        expect(clue).toMatchObject({ severity: "blocks", root: `status:${ids.mira}`, targets: [P("O selo")], entryIds: [ids.mira] })
        expect(dto.places[`entry:${ids.mira}`]).toMatchObject({ area: "mundo", record: ids.mira })
        expect(dto.places[`target:${P("O selo")}`]).toMatchObject({ area: "sessoes", script: P("Noite 1") })
        expect(dto.targets[P("O selo")]).toMatchObject({ title: "O selo", hold: null })
        expect(dto.entries.map((row) => row.id)).toContain(ids.mira)
    })

    it("ignorar exige motivo, vale enquanto a evidência é a mesma e volta quando ela muda", async () => {
        await kill()
        await ignore("clue", " ", 400)
        expect(await coherenceDecisions().countDocuments({})).toBe(0)
        expect((await ignore("clue", "Ela deixou uma carta.", 409, { stamp: "velho" })).code).toBe("FINDING_GONE")
        expect(find(await ignore("clue", "Ela deixou uma carta."), "clue")).toMatchObject({ ignored: { reason: "Ela deixou uma carta." }, reopened: null, revision: 1 })
        // Outra janela, com a revisão de antes.
        expect((await ignore("clue", "Outro motivo.", 409, { revision: 0 })).code).toBe("REVISION_CONFLICT")
        await kill("missing")
        expect(find(await load(), "clue")).toMatchObject({ ignored: null, reopened: "Ela deixou uma carta." })
        const { key, revision } = find(await load(), "clue")
        expect(find(await post("decide", { ignore: false, key, revision }), "clue")).toMatchObject({ ignored: null, reopened: null, revision: 0 })
    })

    it("verificar de novo diz o que surgiu e o que se resolveu", async () => {
        await post("check")
        await kill()
        await post("check")
        expect(find(await load(), "clue").fresh).toBe(true)
        await kill("alive")
        const dto = await load()
        expect(find(dto, "clue")).toBeUndefined()
        const own = { key: `clue:${P("O selo")}`, title: "“O selo” não tem como ser descoberta" }
        expect(dto.solved).toContainEqual({ ...own, confirmed: false })
        const { solved } = await post("check")
        expect(solved).toContainEqual({ ...own, confirmed: true })
    })

    it("verificar um ponto refaz só o marco dele e do que tem a mesma causa", async () => {
        const tobias = async (status: string) => editEntry(ids.tobias, (await JournalEntries.findById(ids.tobias).lean())!.revision, { title: "Tobias", body: "", status })
        const seller = (dto: CoherenceDto) => dto.findings.find((row) => row.targets.includes(P("Vendedor")))!
        await post("check")
        await kill()
        await tobias("dead")
        const full = await post("check")
        expect([find(full, "clue").checkedAt, seller(full).checkedAt]).toEqual([full.checked!.at, full.checked!.at])
        const { key } = find(full, "clue")
        const other = await post("check", { key })
        expect(other.checked!.at).toBe(full.checked!.at)
        expect(find(other, "clue").checkedAt).toBeGreaterThan(full.checked!.at)
        expect(seller(other)).toMatchObject({ checkedAt: full.checked!.at, fresh: true })

        await kill("alive")
        await tobias("alive")
        const own = "“O selo” não tem como ser descoberta"
        const { solved } = await post("check", { key })
        const of = (rows: CoherenceDto["solved"], title: string) => rows.find((row) => row.title === title)?.confirmed
        expect([of(solved, own), of(solved, seller(full).title)]).toEqual([true, false])
        expect(of((await post("check")).solved, seller(full).title)).toBe(true)
        expect((await post("check", { key: "clue:x" }, 409)).code).toBe("FINDING_GONE")
    })
})

describe("simulação", () => {
    it("cenário de aceite: a morte do informante alcança pista, missão e facção, e nada fica na campanha", async () => {
        const before = await snapshot()
        await load()
        await post("check")
        const { current } = await suppose()
        const titles = current!.result!.impacts.map((row) => row.title).join("\n")
        expect(titles).toMatch(/O selo/)
        expect(titles).toMatch(/Achar o selo/)
        expect(titles).toMatch(/Culto da Lua/)
        // Os achados de verdade não veem a hipótese.
        expect(find(await load(), "clue")).toBeUndefined()
        expect((await leave((await area()).revision)) as SimulationDto).toMatchObject({ current: null, revision: 0 })
        expect(await simulations().countDocuments({})).toBe(0)
        expect(await snapshot()).toBe(before)
    })

    it("recusa hipótese que não vale, outra janela e pedido fora do formato", async () => {
        expect((await suppose({ type: "being", entryId: ids.mira, status: "alive" }, 409)).code).toBe("HYPOTHESIS_INVALID")
        await suppose()
        expect((await suppose({ type: "time", hours: 24 }, 409, { rev: 0 })).code).toBe("REVISION_CONFLICT")
        await suppose({ type: "time", hours: 0 }, 400)
        await suppose({ type: "teletransporte" } as never, 400)
    })

    it("sair só apaga a hipótese que a janela mostrava", async () => {
        const { revision } = await suppose()
        const other = await suppose({ type: "time", hours: 24 })
        expect((await leave(revision, 409)).code).toBe("REVISION_CONFLICT")
        expect((await area()).current?.hypothesis).toEqual({ type: "time", hours: 24 })
        await leave(other.revision)
        expect(await simulations().countDocuments({})).toBe(0)
        // A resposta se perdeu e a tela repetiu: já estava feito.
        await leave(other.revision)
    })

    it("a hipótese que deixou de valer diz por quê, sem quebrar a tela", async () => {
        await suppose()
        await kill()
        expect((await area()).current).toMatchObject({ result: null, problem: expect.stringMatching(/diário/) })
    })

    it("a análise por IA fica como ideia, só com trecho conferido, e envelhece com os impactos", async () => {
        ai.answers.simulation = () => ({ ideas: [{ group: "consequence", title: "O culto recruta", text: "Poderia buscar outra espiã.", quote: "Se Mira morrer" }, { group: "path", title: "Inventada", text: "x", quote: "isto não está no texto" }] })
        await suppose()
        await analyze("simulation/analyze")
        await sweep()
        expect((await area()).current).toMatchObject({ aged: false, ideas: [{ title: "O culto recruta" }] })
        expect(ai.generate.mock.calls.at(-1)![0]).toMatchObject({ consumption: { origin: "campaign-coherence" }, endUser: U.gm })
        await sessionBlocks().deleteOne({ _id: P("Informante") })
        expect((await area()).current).toMatchObject({ aged: true })
    })

    it("nada da hipótese nem da análise fica fora da simulação, e sair apaga tudo", async () => {
        const everything = async (own: boolean) => {
            const names = (await mongoose.connection.db!.listCollections().toArray()).map((row) => row.name).filter((name) => own || name !== "campaign_simulations")
            return JSON.stringify(await Promise.all(names.map((name) => mongoose.connection.collection(name).find({}).toArray())))
        }
        ai.answers.simulation = () => ({ ideas: [{ group: "consequence", title: "O culto recruta", text: "Poderia buscar outra espiã.", quote: "Se Mira morrer" }, { group: "path", title: "Descartada", text: "x", quote: "não está no texto" }] })
        const { revision } = await suppose()
        await analyze("simulation/analyze")
        await sweep()
        expect((await area()).current!.ideas).toHaveLength(1)
        expect(await everything(false)).not.toMatch(/O culto recruta|Se Mira morrer|Descartada/)
        // Repetir com os mesmos impactos não paga de novo.
        await coherenceRuns().updateMany({}, { $set: { state: "running", simulation: { revision }, next: 0 }, $unset: { claim: 1, until: 1 } })
        await sweep()
        expect(calls()).toEqual(["simulation"])
        await leave(revision)
        expect(await everything(true)).not.toMatch(/O culto recruta|Se Mira morrer|Descartada/)
    })

    it("sair no meio da análise não grava nem ressuscita a hipótese", async () => {
        await suppose()
        await analyze("simulation/analyze")
        ai.before = async () => void (await simulations().deleteMany({}))
        await sweep()
        expect(await simulations().countDocuments({})).toBe(0)
    })
})

describe("leitura por IA", () => {
    const ghost = () => ({ people: [{ person: "P1", passage: "T1", quote: "Mira conta ao grupo.", why: "Pode ser uma lembrança.", confidence: "sure" }], secrets: [] })

    it("só roda a pedido, cobra uma vez por cena e não repete o que não mudou", async () => {
        await kill()
        expect((await load()).run).toMatchObject({ unread: 1, state: "idle" })
        expect(ai.generate).not.toHaveBeenCalled()
        const operation = op()
        for (let i = 0; i < 2; i++) await post("analyze", {}, 202, { rev: 0, operation })
        expect((await sweep()).run).toMatchObject({ state: "ready", unread: 0 })
        expect(calls()).toEqual(["scene"])
        expect((await analyze("analyze", 409)).code).toBe("NOTHING_TO_READ")
        // Mudar a cena abre só a leitura dela.
        await sessionBlocks().updateOne({ _id: P("Informante") }, { $set: { "content.play": "Mira canta." } as never })
        expect((await load()).run.unread).toBe(1)
        await sessionBlocks().updateOne({ _id: P("Vendedor") }, { $set: { "content.play": "Tobias dorme." } as never })
        expect((await load()).run.unread).toBe(1)
        expect(calls()).toEqual(["scene"])
    })

    it("a citação conferida muda a natureza; a inventada é descartada", async () => {
        await kill()
        const claim = (quote: string, person = "P1") => (prompt: string) => ({ people: [{ person, passage: /^(T\d+) \| Informante/m.exec(prompt)![1], quote, why: "Parece uma visão.", confidence: "sure" }], secrets: [] })
        const own = (dto: CoherenceDto) => dto.findings.find((row) => row.kind === "unavailable" && row.targets.includes(P("Informante")))
        expect(own(await load())).toMatchObject({ nature: "contradiction", by: "rule" })
        ai.answers.scene = claim("olha a porta")
        await analyze()
        expect(own(await sweep())).toMatchObject({ nature: "intentional", by: "ai", certainty: "likely" })
        for (const [text, answer] of [["Mira fala e olha a janela.", claim("frase que não existe")], ["Mira fala e olha a rua.", claim("olha a rua", "P9")]] as const) {
            ai.answers.scene = answer
            await sessionBlocks().updateOne({ _id: P("Informante") }, { $set: { "content.play": text } as never })
            await analyze()
            expect(own(await sweep())).toMatchObject({ nature: "contradiction", by: "rule" })
            expect((await coherenceReadings().find({}).toArray()).flatMap((row) => row.readings)).toEqual([])
        }
    })

    it("resposta cortada ou falha não apaga as regras, e o reinício retoma sem perder a fila", async () => {
        await kill()
        ai.before = () => {
            throw new Error("503")
        }
        await analyze()
        const broken = await sweep()
        expect(find(broken, "clue")).toBeDefined()
        expect(["running", "failed"]).toContain(broken.run.state)
        ai.before = null
        ai.answers.scene = ghost
        await coherenceRuns().updateMany({}, { $set: { state: "running", claim: "morto", until: Date.now() - 1, next: 0 } })
        expect(await recoverCoherence()).toBe(1)
        await vi.waitFor(async () => expect((await coherenceRuns().findOne({ _id: world.id }))?.state).toBe("ready"))
    })

    it("parar no meio descarta a resposta que chega depois", async () => {
        await kill()
        await analyze()
        ai.before = async () => void (await post("stop"))
        ai.answers.scene = ghost
        await sweep()
        expect((await load()).run).toMatchObject({ state: "idle", unread: 1 })
        expect(await coherenceReadings().countDocuments({})).toBe(0)
    })

    it("sem agente, as regras continuam valendo", async () => {
        await kill()
        agent.available = false
        const dto = await load()
        expect(dto.run.available).toBe(false)
        expect(find(dto, "clue")).toBeDefined()
    })

    it("a hipótese aberta não entra no que a IA lê da campanha", async () => {
        await kill()
        await suppose({ type: "being", entryId: ids.tobias, status: "missing" })
        await analyze()
        await sweep()
        expect(promptsOf("scene").join()).toContain("Mira")
        expect(promptsOf("scene").join()).not.toMatch(/Tobias|Se .* desaparecer/)
    })
})

describe("encaminhar para os ajustes", () => {
    /** Troca o texto e, se o item tem uma fonte, a ligação dela pelo código de Tobias. */
    const tellTobias = (item: AskedItem, prompt = "") => {
        const own = item.fields.find((row) => row.text.includes("Mira"))
        const code = /^(E\d+) \|.*\| Tobias/m.exec(prompt)?.[1]
        const source = code && item.fields.find((row) => row.label === "Fonte da forma 1")
        const base = { item: item.item, why: "Você pediu outra fonte.", causes: item.causes.map((row) => row.code) }
        return own ? { ...base, action: "adapt", fields: [{ field: own.field, text: own.text.replace("Mira", "Tobias") }, ...(source ? [{ field: source.field, text: code }] : [])] } : { ...base, action: "keep", fields: [] }
    }
    const reconcile = () => read(adjust("")) as Promise<ReconcileDto>
    const target = (dto: ReconcileDto, id: string) => dto.targets.find((row) => row.id === id)!
    const act = async (path: string, data: object, status = 200, rev?: number) => read(adjust(path, "POST", data, rev === undefined ? {} : { rev }), status) as Promise<ReconcileDto & { code: string }>
    const propose = async () => {
        await act("propose", { places: [P("Noite 1")] }, 202, (await reconcile()).run.revision)
        await reconcileRuns().updateMany({}, { $set: { next: 0 } })
        await sweepReconcile({ schedule: false })
    }
    const seen = async (id: string) => {
        const { stamp } = target(await reconcile(), id)
        return { id, stamp }
    }
    const send = async (over: object = {}, status = 200) => {
        const { key, stamp, targets } = find(await load(), "clue")
        return post("forward", { id: randomUUID(), from: { type: "finding", key, stamp }, targets, text: "Dê outra fonte para esta pista.", ...over }, status)
    }
    beforeEach(() => {
        proposer.answer = tellTobias
        proposer.before = null
    })

    it("incoerência real corrigida pelo P11 some da verificação, e desfazer devolve o texto", async () => {
        await kill()
        const before = JSON.stringify(await sessionBlocks().find({}).sort({ _id: 1 }).toArray())
        expect(find(await send(), "clue").forwarded).toBe(true)
        expect((await send({}, 409)).code).toBe("ALREADY_FORWARDED")
        // Encaminhar não muda a preparação.
        expect(JSON.stringify(await sessionBlocks().find({}).sort({ _id: 1 }).toArray())).toBe(before)

        await propose()
        const prompt = proposer.generate.mock.calls.at(-1)![0].prompt
        expect(prompt).toContain("Dê outra fonte para esta pista.")
        expect(prompt).toContain("pedidos-do-mestre")
        const dto = await reconcile()
        expect(dto.causes.find((row) => row.request)).toMatchObject({ request: { from: "check", aged: false } })
        expect(target(dto, P("O selo")).item).toMatchObject({ state: "open", action: "adapt" })
        await act("decide", { action: "accept", items: [await seen(P("O selo"))] })
        await act("apply", { items: [await seen(P("O selo"))] })
        const way = async () => ((await sessionBlocks().findOne({ _id: P("O selo") }))!.content as { ways: object[] }).ways[0]
        expect(await way()).toMatchObject({ id: P("forma"), text: "Tobias conta ao grupo.", source: ref(ids.tobias) })
        // A causa deixou de existir, e não só o texto.
        expect(find(await load(), "clue")).toBeUndefined()

        const [last] = (await reconcile()).applications
        await act(`undo/${last!.id}`, { stamp: last!.undo!.stamp, overwrite: [] })
        expect(await way()).toMatchObject({ text: "Mira conta ao grupo.", source: ref(ids.mira) })
        expect(find(await load(), "clue")).toMatchObject({ nature: "contradiction", severity: "blocks" })
        expect(target(await reconcile(), P("O selo"))).toBeDefined()
    })

    it.each([true, false])("depois de corrigido, o ponto ainda pode ser conferido sem mexer no marco dos outros (verificado antes: %s)", async (checkedBefore) => {
        const seller = (dto: CoherenceDto) => dto.findings.find((row) => row.targets.includes(P("Vendedor")))!
        await post("check")
        await kill()
        await editEntry(ids.tobias, (await JournalEntries.findById(ids.tobias).lean())!.revision, { title: "Tobias", body: "", status: "dead" })
        if (checkedBefore) await post("check")
        const { checked } = await load()
        const { key } = find(await send(), "clue")
        const [mark] = await coherenceChecks().find({}).toArray()
        // O que os ajustes gravariam: a pista passa a depender de um lugar, e não de quem morreu.
        await sessionBlocks().updateOne({ _id: P("O selo") }, { $set: { "content.ways": [{ id: P("forma"), text: "Uma carta no balcão.", source: null, sceneId: null }] } as never })
        const back = await load()
        expect(find(back, "clue")).toBeUndefined()
        expect(back.solved.find((row) => row.key === key)).toMatchObject({ confirmed: false })

        const after = await post("check", { key })
        expect(after.solved.find((row) => row.key === key)).toMatchObject({ confirmed: true })
        expect(after.checked).toEqual(checked)
        expect(seller(after)).toMatchObject({ checkedAt: seller(back).checkedAt, fresh: seller(back).fresh })
        // A cena em que Mira ainda tem papel tem a mesma causa: entra no recorte, mesmo sem outra verificação no meio.
        const informant = after.findings.find((row) => row.targets.includes(P("Informante")))!
        expect(informant.checkedAt).toBeGreaterThan(checked!.at)
        expect(after.findings.filter((row) => row.root !== informant.root).map((row) => row.checkedAt)).toEqual(back.findings.filter((row) => row.root !== informant.root).map((row) => row.checkedAt))
        const about = (rows: { targets: string[] }[] | null) => rows?.filter((row) => row.targets.includes(P("Vendedor")))
        const [next] = await coherenceChecks().find({}).toArray()
        expect(about(next!.findings)).toEqual(about(mark!.findings))
    })

    it("a IA só liga a quem está na lista: um código inventado não vira ligação", async () => {
        await kill()
        await send()
        proposer.answer = (item) => ({ item: item.item, action: "adapt", why: "x", causes: item.causes.map((row) => row.code), fields: item.fields.filter((row) => row.label === "Fonte da forma 1").map(({ field }) => ({ field, text: "E99" })) })
        await propose()
        expect(target(await reconcile(), P("O selo")).item?.action).not.toBe("adapt")
        expect(proposer.generate.mock.calls.at(-1)![0].prompt).toMatch(/<ligacoes>[^<]*\| Tobias/)
    })

    it("texto bom com ligação inválida não vira meia troca: o item fica sem proposta", async () => {
        await kill()
        await send()
        proposer.answer = (item, prompt) => {
            const row = tellTobias(item, prompt)
            return { ...row, fields: row.fields.map((field) => (/^E\d+$/.test(field.text) ? { ...field, text: "E99" } : field)) }
        }
        await propose()
        const { item } = target(await reconcile(), P("O selo"))
        expect(item?.action).not.toBe("adapt")
        expect(JSON.stringify(item ?? null)).not.toContain("Tobias conta")
    })

    it("a ligação devolvida como estava não atrapalha a mudança do texto", async () => {
        await kill()
        await send()
        proposer.answer = (item) => ({ item: item.item, action: "adapt", why: "Outro lugar.", causes: item.causes.map((row) => row.code), fields: item.fields.map(({ field, label, text }) => ({ field, text: label.startsWith("Fonte") ? text : text.replace("Mira conta", "Mira escreve") })) })
        await propose()
        expect(target(await reconcile(), P("O selo")).item).toMatchObject({ action: "adapt" })
    })

    it("a evidência que muda entre a proposta e a aplicação segura o ajuste", async () => {
        await kill()
        await send()
        await propose()
        await act("decide", { action: "accept", items: [await seen(P("O selo"))] })
        const old = await seen(P("O selo"))
        await kill("missing")
        expect((await reconcile()).causes.find((row) => row.request)?.request).toMatchObject({ aged: true })
        await act("apply", { items: [old] }, 409)
        expect(JSON.stringify((await sessionBlocks().findOne({ _id: P("O selo") }))!.content)).toContain("Mira")
    })

    it("o item travado não muda, mesmo com pedido", async () => {
        await kill()
        await send()
        await sessionBlocks().updateOne({ _id: P("O selo") }, { $set: { locked: true } })
        expect(target(await reconcile(), P("O selo")).hold).toBe("locked")
        proposer.generate.mockClear()
        expect((await act("propose", { places: [P("Noite 1")] }, 400, (await reconcile()).run.revision)).code).toBe("NOTHING_TO_DO")
        expect(proposer.generate).not.toHaveBeenCalled()
    })

    it("da simulação segue só o texto confirmado, nunca a hipótese", async () => {
        const { current, revision } = await suppose()
        const impact = current!.result!.impacts.find((row) => row.targets.includes(P("O selo")))!
        const id = randomUUID()
        const body = { id, from: { type: "impact", id: impact.id, stamp: impact.stamp, revision }, targets: [P("O selo")], text: "Dê outra fonte para esta pista." }
        await post("forward", body)
        await post("forward", body)
        expect(await reconcileRequests().countDocuments({})).toBe(1)
        expect(JSON.stringify(await reconcileRequests().find({}).toArray())).not.toMatch(/morrer|morto|hipótese|hypothesis/i)
        await leave(revision)
        await propose()
        const prompt = proposer.generate.mock.calls.at(-1)![0].prompt
        expect(prompt).toContain("Dê outra fonte para esta pista.")
        expect(prompt).not.toMatch(/morrer|Se Mira|Situação: Morto/)
        expect((await reconcile()).causes.find((row) => row.request)).toMatchObject({ request: { from: "simulation" }, facts: [] })
    })

    it("item que não é do achado, texto vazio e achado que mudou são recusados", async () => {
        await kill()
        expect((await send({ targets: [P("Vendedor")] }, 409)).code).toBe("FINDING_GONE")
        await send({ text: "" }, 400)
        expect((await send({ from: { type: "finding", key: "clue:x", stamp: "y" } }, 409)).code).toBe("FINDING_GONE")
        expect(await reconcileRequests().countDocuments({})).toBe(0)
    })

    it("o impacto que mudou depois de aberto, e o item que ficou travado, não seguem com o texto antigo", async () => {
        const { current, revision } = await suppose()
        const impact = current!.result!.impacts.find((row) => row.targets.includes(P("O selo")))!
        const body = { id: randomUUID(), from: { type: "impact", id: impact.id, stamp: impact.stamp, revision }, targets: [P("O selo")], text: "Dê outra fonte para esta pista." }
        await sessionBlocks().updateOne({ _id: P("O selo") }, { $set: { "content.title": "O selo partido" } as never })
        expect((await post("forward", body, 409)).code).toBe("FINDING_GONE")
        await sessionBlocks().updateOne({ _id: P("O selo") }, { $set: { "content.title": "O selo", locked: true } as never })
        expect((await area()).current!.result!.impacts.find((row) => row.id === impact.id)?.stamp).toBe(impact.stamp)
        expect((await post("forward", body, 409)).code).toBe("TARGET_HELD")
        expect(await reconcileRequests().countDocuments({})).toBe(0)
    })

    it("a evidência do impacto que muda sem mudar título, id nem resumo também segura o pedido antigo", async () => {
        const read = async () => (await area()).current!.result!.impacts.find((row) => row.targets.includes(P("O selo")))!
        const { revision } = await suppose()
        const impact = await read()
        await sessionBlocks().updateOne({ _id: P("O selo") }, { $set: { "content.ways.0.text": "Mira conta no cais." } as never })
        const now = await read()
        expect({ ...now, stamp: "" }).toEqual({ ...impact, stamp: "" })
        const body = (stamp: string) => ({ id: randomUUID(), from: { type: "impact", id: impact.id, stamp, revision }, targets: [P("O selo")], text: "Dê outra fonte para esta pista." })
        expect((await post("forward", body(impact.stamp), 409)).code).toBe("FINDING_GONE")
        expect(await reconcileRequests().countDocuments({})).toBe(0)
        await post("forward", body(now.stamp))
        expect(await reconcileRequests().countDocuments({})).toBe(1)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())

    it.each(["coherence.run", "simulation.run"])("%s: uma vez por rodada, e repetir o pedido não conta", async (name) => {
        await (name === "simulation.run" ? suppose() : kill())
        const operation = op()
        for (let i = 0; i < 2; i++) await post(name === "simulation.run" ? "simulation/analyze" : "analyze", {}, 202, { rev: 0, operation })
        await sweep()
        await sweep()
        expect(preparation("operations_total")).toEqual({ [`${name}/ok`]: 1 })
        expect(preparation("wait_seconds_count")).toEqual({ [name]: 1 })
        expect(preparation("operation_duration_seconds_count")).toEqual({ [name]: 1 })
        expect(preparation("resumes_total")).toEqual({})
    })

    it.each(["coherence.run", "simulation.run"])("%s: só a última tentativa encerra, e pedir de novo é outra medição", async (name) => {
        const path = name === "simulation.run" ? "simulation/analyze" : "analyze"
        await (name === "simulation.run" ? suppose() : kill())
        ai.before = () => {
            throw new Error("503")
        }
        await analyze(path)
        await sweep()
        expect(preparation("operations_total")).toEqual({})
        for (let i = 0; i < 4; i++) await sweep()
        expect((await load()).run.state).toBe("failed")
        expect(preparation("operations_total")).toEqual({ [`${name}/error`]: 1 })
        expect(preparation("failures_total")).toEqual({ [`${name}/provider`]: 1 })
        await coherenceRuns().updateMany({}, { $set: { "metered.at": Date.now() - 7_200_000 } })
        ai.before = null
        await analyze(path)
        await sweep()
        expect(results(name)).toEqual({ error: 1, ok: 1 })
        expect(preparation("operation_duration_seconds_sum")[name]).toBeLessThan(3600)
    })

    it.each(["coherence.run", "simulation.run"])("%s: a que caiu no meio é retomada e continua a mesma conta", async (name) => {
        await (name === "simulation.run" ? suppose() : kill())
        await analyze(name === "simulation.run" ? "simulation/analyze" : "analyze")
        const { round } = (await coherenceRuns().findOne({}))!
        await coherenceRuns().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, metered: { round, at: Date.now() - 600_000 } } })
        await sweep()
        expect(preparation("operations_total")).toEqual({ [`${name}/ok`]: 1 })
        expect(preparation("resumes_total")).toEqual({ [`${name}/interrupted`]: 1 })
        expect(preparation("operation_duration_seconds_sum")[name]).toBeGreaterThanOrEqual(600)
    })

    it("a análise sem hipótese aberta e a leitura parada no meio contam como canceladas, não como falha", async () => {
        await suppose()
        await analyze("simulation/analyze")
        await simulations().deleteMany({})
        expect((await sweep()).run.state).toBe("ready")
        await kill()
        await analyze()
        ai.before = async () => void (await post("stop"))
        expect((await sweep()).run.state).toBe("idle")
        await post("stop")
        expect(preparation("operations_total")).toEqual({ "simulation.run/cancelled": 1, "coherence.run/cancelled": 1 })
        expect(preparation("requests_total")).toEqual({ "simulation.run/one": 1, "coherence.run/one": 1 })
        expect(preparation("failures_total")).toEqual({})
    })

    it("desligada, lê igual e nada é gravado para ela", async () => {
        telemetry.configure({ enabled: false })
        await kill()
        await analyze()
        expect((await sweep()).run.state).toBe("ready")
        expect((await coherenceRuns().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })

    it("nem a hipótese, nem a ideia, nem o texto da campanha saem na coleta", async () => {
        ai.answers.simulation = () => ({ ideas: [{ group: "consequence", title: "O culto recruta", text: "Poderia buscar outra espiã.", quote: "Se Mira morrer" }] })
        await suppose()
        await analyze("simulation/analyze")
        await sweep()
        expect((await area()).current!.ideas).toHaveLength(1)
        expect(results("simulation.run")).toEqual({ ok: 1 })
        expect(JSON.stringify((await coherenceRuns().findOne({}))!.metered)).toMatch(/^\{"round":\d+,"at":\d+\}$/)
        expect(telemetry.render()).not.toMatch(new RegExp(`Mira|morrer|dead|recruta|selo|${ids.mira}|${world.id}|${U.gm}`))
    })
})
