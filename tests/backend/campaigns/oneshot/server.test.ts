import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChapterDto } from "@/features/campaigns/chapters/dto"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { castMembers } from "@/features/campaigns/models/cast"
import { chapterParts, chapterPreps } from "@/features/campaigns/models/chapters"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { materials, versions } from "@/features/campaigns/models/materials"
import { oneShotRuns } from "@/features/campaigns/models/oneshot"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { readyMarks, readyRuns } from "@/features/campaigns/models/ready"
import { scenePreps } from "@/features/campaigns/models/scene-prep"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { sessionRoutes } from "@/features/campaigns/models/session-routes"
import { structureItems, structures, structureStages } from "@/features/campaigns/models/structure"
import type { OneShotDto, OneShotEstimateDto } from "@/features/campaigns/oneshot/dto"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { chaptersRoute } from "@/features/campaigns/server/chapters/route"
import { holdChapterWorker } from "@/features/campaigns/server/chapters/wake"
import { sweepChapters } from "@/features/campaigns/server/chapters/worker"
import { recoverOneShots } from "@/features/campaigns/server/oneshot/recovery"
import { oneShotRoute } from "@/features/campaigns/server/oneshot/route"
import { holdOneShotWorker } from "@/features/campaigns/server/oneshot/wake"
import { sweepOneShots } from "@/features/campaigns/server/oneshot/worker"
import { readyRoute } from "@/features/campaigns/server/ready/route"
import { holdReadyWorker } from "@/features/campaigns/server/ready/wake"
import { sweepReady } from "@/features/campaigns/server/ready/worker"
import { holdPlaceWorker } from "@/features/campaigns/server/scene-prep/wake"
import { sweepPlaces } from "@/features/campaigns/server/scene-prep/worker"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import { structureRoute } from "@/features/campaigns/server/structure/route"
import { holdStructureWorker } from "@/features/campaigns/server/structure/wake"
import { sweepStructures } from "@/features/campaigns/server/structure/worker"
import type { ReadyDto } from "@/features/campaigns/ready/dto"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { StructureDto } from "@/features/campaigns/structure/dto"
import { previewApproval } from "@/features/campaigns/structure/preview"
import type { StructureItem } from "@/features/campaigns/structure/types"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { resetCast, writer } from "../cast/mocks"
import { ai as chapterAi, resetChapters } from "../chapters/mocks"
import { add, P, plan } from "../plan/build"
import { ai as scriptAi, resetPreps } from "../session-prep/mocks"
import { addMaterial, ai as storyAi, BOOK, resetStructurer } from "../structure/mocks"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

/** Preço de cada resposta e o previsto de cada pedido: os dois mudam por teste. */
const price = vi.hoisted(() => ({ paid: 0.1 as number | null, step: 0.01 as number | null }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server", () => ({ createStepPricer: async () => ({ price: () => ({ usd: price.step }) }) }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => {
    const [cast, story, chapters, scripts] = await Promise.all([import("../cast/mocks"), import("../structure/mocks"), import("../chapters/mocks"), import("../session-prep/mocks")])
    const { AiConsumption: Paid } = await import("@/lib/db/models/AiConsumption")
    const by: Record<string, (call: never) => Promise<unknown>> = { "campaign-structure": story.ai.generate, "campaign-chapters": chapters.ai.generate, "campaign-sessions": scripts.ai.generate }
    return {
        generateAiText: async (call: { consumption: { origin: string; subject: string }; consumptionKey: string }) => {
            const { origin, subject } = call.consumption
            if (origin === "campaign-cast") return cast.writer.generate(call as never)
            if (!by[origin]) throw new Error(`Origem inesperada: ${origin}`)
            const answer = await by[origin](call as never)
            await Paid.collection.insertOne({ dedupKey: call.consumptionKey, provider: "openai", origin, subject, model: "mestre", costUsd: price.paid, createdAt: new Date() } as never)
            return answer
        },
    }
})
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => ({ ...(await import("../cast/mocks")).settings, availability: async () => ({ available: true, reason: null }) }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { plan: { enabled: false } } }) }))
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

/** A rota lê `action`; o `caller` da casa manda `path`. */
const call = caller("oneshot", (req, { params }) => (oneShotRoute as unknown as Handler)(req, { params: params.then((found) => ({ ...found, action: (found as { path?: string[] }).path })) }))
const load = () => read(call("")) as Promise<OneShotDto>
const post = (action: string, body: unknown = {}, status = 200, operation = "") => read(call(action, "POST", body, { operation: operation || op() }), status) as Promise<OneShotDto & { code: string; error: string }>
const story = (over: object = {}) => ({ materials: [] as string[], idea: "Uma noite em Ravena.", houseRules: "", freedom: "balanced", levels: null, chapters: null, ...over })
const start = (over: object = {}, status = 202, operation = op()) => post("start", { level: "narrative", story: story(), limitUsd: null, ...over }, status, operation)
const onRun = async (action: string, body: unknown = {}, status = 200) => post(action, body, status, (await load()).run!.id)
const stages = (dto: OneShotDto) => Object.fromEntries(dto.stages.map((row) => [row.step, row.stage]))

const turn = async () => {
    const soon = { $set: { next: 0 } }
    await oneShotRuns().updateMany({}, soon)
    await sweepOneShots({ schedule: false })
    await Promise.all([structures().updateMany({}, soon), chapterPreps().updateMany({}, soon), sessionPreps().updateMany({}, soon), readyRuns().updateMany({}, soon), castMembers().updateMany({}, soon), scenePreps().updateMany({}, soon)])
    await sweepStructures({ schedule: false })
    await sweepChapters({ schedule: false })
    await sweepPreps({ schedule: false })
    await sweepReady({ schedule: false })
    await sweepCast({ schedule: false })
    await sweepPlaces({ schedule: false })
}
/** Roda tudo até a rodada parar: terminou, falhou ou espera o mestre. */
const settle = async () => {
    for (let i = 0; i < 80; i++) {
        await turn()
        await oneShotRuns().updateMany({}, { $set: { next: 0 } })
        await sweepOneShots({ schedule: false })
        if ((await oneShotRuns().findOne({}))!.state !== "running") return load()
    }
    throw new Error(`Não parou: ${JSON.stringify(await oneShotRuns().findOne({}))}`)
}
const structure = caller("structure", structureRoute as unknown as Handler)
const chapters = caller("chapters", chaptersRoute as unknown as Handler)
const ready = caller("ready", readyRoute as unknown as Handler)
const approveStory = async () => {
    const dto = (await read(structure(""))) as StructureDto
    const items = dto.items.map(({ content, ...row }) => ({ ...row, machine: content, edit: null })) as unknown as StructureItem[]
    const ids = items.map((row) => row.id)
    await read(structure("approve", "POST", { ids, expected: previewApproval(ids, items).ids }, { rev: dto.run!.revision }))
}
const applyChapter = async (id: string) => {
    let dto = (await read(chapters(id))) as ChapterDto
    // Quem tem o mesmo nome de alguém da campanha espera a escolha dele.
    for (const target of dto.preview.blocked) dto = (await read(chapters(`${id}/commands`, "POST", { type: "target", id: target, target: "new" }, { rev: dto.run.revision }))) as ChapterDto
    await read(chapters(`${id}/apply`, "POST", { planRevision: dto.planRevision, expected: dto.preview.changes }, { rev: dto.run.revision }))
}
const scripts = caller("session-prep", sessionPrepRoute as unknown as Handler)
/** O roteiro escrito pela IA já vale: o mestre só resolve o que veio citando algo desconhecido. */
const checkScripts = async () => {
    for (const { id } of (await load()).sessions) {
        const { blocks } = (await read(scripts(id))) as SessionPrepDto
        for (const block of blocks.filter((row) => row.alerts.length)) await read(scripts(`${id}/blocks/${block.id}`, "POST", { type: "edit", content: { ...block.content, title: "Carta do duque" } }, { rev: block.revision }))
    }
    return load()
}
const chapterIds = async () => (await load()).stages[2]!.parts.map((part) => part.id)
const asked = () => ({ story: storyAi.generate.mock.calls.length, chapters: chapterAi.generate.mock.calls.length, scripts: scriptAi.generate.mock.calls.length, cast: writer.generate.mock.calls.length })
const book = async () => addMaterial(world.id, "Livro de Ravena", BOOK)

/** Plano pronto, com uma sessão e sem roteiro. */
const seedPlan = (...more: Parameters<typeof plan>) =>
    CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), add("Noite 1", "session", "A cripta", { summary: "A chegada à cripta." }), ...more), revision: 1, editedAt: new Date(), updatedBy: U.gm })

setupWorld()
beforeEach(async () => {
    resetStructurer()
    resetChapters()
    resetPreps()
    resetCast()
    Object.assign(price, { paid: 0.1, step: 0.01 })
    for (const hold of [holdOneShotWorker, holdStructureWorker, holdChapterWorker, holdPrepWorker, holdReadyWorker, holdCastWorker, holdPlaceWorker]) hold(true)
    await Promise.all([oneShotRuns(), structures(), structureItems(), structureStages(), chapterPreps(), chapterParts(), sessionPreps(), sessionBlocks(), readyRuns(), readyMarks(), castMembers(), scenePreps(), sessionRoutes(), materials(), versions()].map((collection) => (collection as { deleteMany: (filter: object) => Promise<unknown> }).deleteMany({})))
    await Promise.all([CampaignPlans.deleteMany({}), AiConsumption.deleteMany({}), JournalEntries.deleteMany({})])
    await CampaignModel.updateOne({ _id: world.id }, { $set: { format: "one_shot", defaults: { ...EMPTY_DEFAULTS, sessions: 1, minutes: 240, players: 4 } } })
    vi.clearAllMocks()
})

describe("critério 1: da ideia ou do PDF até a mesa", () => {
    it.each(["ideia", "material"])("a partir de %s, segue cada etapa sozinho e só para nas decisões do mestre", async (from) => {
        fresh()
        await start({ story: from === "ideia" ? story() : story({ idea: "", materials: [await book()] }) })
        const first = await settle()
        expect(first).toMatchObject({ next: "story", scriptReady: false, tableReady: false, run: { state: "waiting", step: "story", pause: { kind: "review" } } })
        // Nada foi aprovado pelo coordenador.
        expect(await CampaignPlans.countDocuments({ campaignId: world.id })).toBe(0)
        expect(asked()).toMatchObject({ chapters: 0, scripts: 0, cast: 0 })

        await approveStory()
        const second = await settle()
        expect(second).toMatchObject({ next: "chapters", run: { state: "waiting", step: "chapters", pause: { kind: "review" } } })
        for (const id of await chapterIds()) await applyChapter(id)

        const last = await settle()
        expect(last.run).toMatchObject({ state: "done", failure: null })
        expect(last.sessions.length).toBeGreaterThan(0)
        expect(stages(last)).toMatchObject({ materials: "done", story: "done", chapters: "done", scripts: "done" })
        // Um trecho cita o que ninguém reconhece: só ele pode dizer o que é.
        expect(last.scriptReady).toBe(false)
        const checked = await checkScripts()
        expect(checked.scriptReady).toBe(true)
        // Sem mapa, a mesa não está pronta, e a tela diz o que falta e onde.
        expect(checked.tableReady).toBe(false)
        expect(checked.sessions[0]!.pending.map((row) => row.kind)).toContain("place")
        expect(last.next).toBe("check")
        expect(await sessionBlocks().countDocuments({ campaignId: world.id })).toBeGreaterThan(0)
        expect(await readyRuns().countDocuments({ campaignId: world.id })).toBe(last.sessions.length)
        expect(last.run!.spent.usd).toBeGreaterThan(0)

        expect(Object.values(results("oneshot.prepare")).reduce((sum, value) => sum + value, 0)).toBe(1)
        expect(preparation("oneshot_pauses_total")).toEqual({ story: 1, chapters: 1 })
        expect(preparation("oneshot_cost_usd_total").charged).toBeCloseTo(last.run!.spent.usd, 4)
        expect(telemetry.render()).not.toMatch(new RegExp(`Ravena|${world.id}`))
    })

    it("os materiais em leitura seguram a história, e a leitura com IA espera a autorização ou o 'continuar sem ela'", async () => {
        const id = await book()
        await versions().updateMany({}, { $set: { state: "reading" } })
        await start({ story: story({ idea: "", materials: [id] }) })
        await turn()
        expect(stages(await load())).toMatchObject({ materials: "running", story: "todo" })
        expect(asked().story).toBe(0)
        await versions().updateMany({}, { $set: { state: "waiting" } })
        expect(await settle()).toMatchObject({ next: "materials", run: { state: "waiting", step: "materials" } })
        await onRun("continue")
        expect(await settle()).toMatchObject({ next: "story", run: { step: "story" } })
    })

    it("o roteiro de todas as sessões vem antes dos recursos, e cada sessão tem a própria preparação", async () => {
        await seedPlan(add("Noite 2", "session", "A cripta", { summary: "O fim." }))
        await start({ story: null })
        const dto = await settle()
        expect(dto.run!.state).toBe("done")
        expect(asked()).toMatchObject({ story: 0, chapters: 0 })
        const runs = await readyRuns().find({ campaignId: world.id }).toArray()
        expect(runs.map((row) => row._id).sort()).toEqual([P("Noite 1"), P("Noite 2")].sort())
        const written = Math.max(...(await sessionPreps().find({}).toArray()).map((row) => row.updatedAt))
        expect(Math.min(...runs.map((row) => row.startedAt))).toBeGreaterThanOrEqual(written)
    })
})

describe("caminhos de duração (DND-175)", () => {
    it("o que só aparece fora do caminho em uso não é pendência da central", async () => {
        await seedPlan()
        await start({ story: null })
        await settle()
        const { id, pending } = (await checkScripts()).sessions[0]!
        expect(pending.map((row) => row.kind)).toContain("place")
        const { scenes } = (await read(ready(id))) as ReadyDto
        const skip = scenes.map((scene) => ({ id: scene.id, mode: "skip" as const, minutes: null, how: "", transition: "", locked: false, print: "" }))
        const none = { target: null, scenes: [], clues: [], extras: [] }
        await sessionRoutes().insertOne({ _id: id, campaignId: world.id, revision: 1, routes: { essential: none, extended: none }, added: [], applied: { key: "essential", plan: { ...none, scenes: skip } }, updatedAt: Date.now() })
        expect(((await read(ready(id))) as ReadyDto).items.filter((item) => item.kind === "place").every((item) => item.out)).toBe(true)
        expect((await load()).sessions[0]!.pending.map((row) => row.kind)).not.toContain("place")
    })
})

describe("critério 2: interrupção e falha", () => {
    it("falhar no meio guarda o que foi feito, e Continuar não paga de novo", async () => {
        await seedPlan()
        scriptAi.before = (stage) => {
            if (stage === "frame") throw new Error("fora do ar")
        }
        await start({ story: null })
        const failed = await settle()
        expect(failed).toMatchObject({ next: "continue", run: { state: "failed", step: "scripts" } })
        expect(failed.run!.failure).toContain("Noite 1")
        const paid = asked().scripts
        scriptAi.before = null
        scriptAi.generate.mockClear()
        await onRun("continue")
        expect((await settle()).run!.state).toBe("done")
        expect(scriptAi.generate.mock.calls.length).toBeLessThan(paid)
    })

    it("a queda entre gravar a intenção e pedir não duplica nem perde o pedido", async () => {
        await seedPlan()
        await start({ story: null })
        // O servidor caiu logo depois de gravar: nada foi enviado.
        await oneShotRuns().updateOne({}, { $set: { step: "scripts", asked: { [`session:${P("Noite 1")}`]: 0 }, claim: "outro", until: 1, next: 0 } })
        await turn()
        expect(await sessionPreps().countDocuments({ campaignId: world.id })).toBe(1)
        const { revision } = (await sessionPreps().findOne({}))!
        // E caiu de novo, agora com o pedido já na fila.
        await oneShotRuns().updateOne({}, { $set: { claim: "outro", until: 1, next: 0 } })
        await recoverOneShots()
        await settle()
        expect((await sessionPreps().findOne({}))!.revision).toBeGreaterThanOrEqual(revision)
        const outlines = scriptAi.generate.mock.calls.filter(([request]) => request.instructions.includes("Monte a lista de cenas"))
        expect(outlines).toHaveLength(1)
    })

    it("quem perdeu a posse não grava por cima, e a operação repetida não começa outra rodada", async () => {
        await seedPlan()
        const operation = op()
        await start({ story: null }, 202, operation)
        const { startedAt } = (await oneShotRuns().findOne({}))!
        await start({ story: null }, 202, operation)
        expect((await oneShotRuns().findOne({}))!.startedAt).toBe(startedAt)
        expect((await start({ story: null }, 409)).code).toBe("ONE_SHOT_RUNNING")
        await oneShotRuns().updateOne({}, { $set: { claim: "outro", until: Date.now() + 60_000, next: 0 } })
        await sweepOneShots({ schedule: false })
        expect(await sessionPreps().countDocuments({})).toBe(0)
        // Continuar com a rodada de outra janela é recusado.
        expect((await post("continue", {}, 409, op())).code).toBe("REVISION_CONFLICT")
    })

    it("parar cancela o que a rodada pediu e mantém o que ficou pronto", async () => {
        fresh()
        await seedPlan()
        await start({ story: null })
        await oneShotRuns().updateMany({}, { $set: { next: 0 } })
        await sweepOneShots({ schedule: false })
        expect((await sessionPreps().findOne({}))!.state).toBe("running")
        const stopped = await onRun("cancel")
        expect(stopped).toMatchObject({ next: "continue", run: { state: "canceled" } })
        expect((await sessionPreps().findOne({}))!.state).toBe("canceled")
        expect(asked().scripts).toBe(0)
        expect(results("oneshot.prepare")).toEqual({ cancelled: 1 })
        await onRun("continue")
        expect((await settle()).run!.state).toBe("done")
    })

    /** O pedido da one-shot sai; em outra aba, o mestre o para e o começa de novo por conta própria. */
    it.each([
        ["a história", async () => ({ step: "story", seed: async (): Promise<unknown> => undefined, doc: () => structures().findOne({}), send: (action: string, rev: number) => structure(action, "POST", {}, { rev }) })],
        ["o capítulo", async () => ({ step: "chapters", seed: async (): Promise<unknown> => seedPlan(add("A torre", "chapter", null, { summary: "Um capítulo sem sessão." })), doc: () => chapterPreps().findOne({}), send: (action: string, rev: number) => chapters(`${P("A torre")}/${action}`, "POST", {}, { rev }) })],
        ["o roteiro", async () => ({ step: "scripts", seed: async (): Promise<unknown> => seedPlan(), doc: () => sessionPreps().findOne({}), send: (action: string, rev: number) => scripts(`${P("Noite 1")}/${action}`, "POST", {}, { rev }) })],
    ] as const)("parar não alcança %s que o mestre recomeçou em outra aba", async (_name, make) => {
        const { step, seed, doc, send } = await make()
        await seed()
        await start(step === "story" ? {} : { story: null })
        await oneShotRuns().updateMany({}, { $set: { next: 0 } })
        await sweepOneShots({ schedule: false })
        const mine = (await doc())!
        expect(mine).toMatchObject({ state: "running", by: (await load()).run!.id })
        expect((await send("cancel", mine.revision)).status).toBe(200)
        expect((await send("retry", (await doc())!.revision)).status).toBeLessThan(300)
        const manual = (await doc())!
        expect(manual).toMatchObject({ state: "running", by: null })
        expect((await onRun("cancel")).run!.state).toBe("canceled")
        expect(await doc()).toMatchObject({ state: "running", revision: manual.revision, generation: manual.generation })
    })
})

describe("o teto de gasto", () => {
    it("para antes da etapa que passaria do teto, sem chamar a IA, e um teto maior a solta", async () => {
        await seedPlan()
        price.step = 1
        await start({ story: null, limitUsd: 0.5 })
        const held = await settle()
        expect(held).toMatchObject({ next: "budget", run: { state: "waiting", step: "scripts", pause: { kind: "budget" }, limitUsd: 0.5 } })
        expect(held.run!.pause!.usd).toBeGreaterThan(0.5)
        expect(asked().scripts).toBe(0)
        // Olhar de novo não a solta, e Continuar não passa por cima do teto.
        expect(await settle()).toMatchObject({ next: "budget" })
        await onRun("continue", {}, 409)
        const freed = await onRun("budget", { limitUsd: null })
        expect(freed.run).toMatchObject({ state: "running", limitUsd: null })
        await settle()
        expect(asked().scripts).toBeGreaterThan(0)
    })
    it("com teto e sem preço conhecido, pergunta em vez de supor zero", async () => {
        await seedPlan()
        price.step = null
        await start({ story: null, limitUsd: 5 })
        expect((await settle()).run).toMatchObject({ state: "waiting", pause: { kind: "price", usd: null } })
        expect(asked().scripts).toBe(0)
    })
    it("a resposta sem preço aparece como desconhecida, e o teto passa a contar o previsto", async () => {
        await seedPlan(add("A torre", "chapter", null, { summary: "Um capítulo sem sessão." }))
        price.paid = null
        await start({ story: null, limitUsd: 90 })
        const dto = await settle()
        expect(dto.run!.spent.unknown).toBeGreaterThan(0)
        expect(dto.run!.estimated.usd).toBeGreaterThan(0)
    })
    it("a estimativa mostra só a próxima etapa e diz o que ainda não dá para saber", async () => {
        const dto = (await read(call("estimate", "POST", { level: "reuse", story: story() }))) as OneShotEstimateDto
        expect(dto).toMatchObject({ step: "story", partial: false, later: ["chapters", "scripts", "resources"] })
        expect(dto.usd).toBeGreaterThan(0)
        price.step = null
        expect((await read(call("estimate", "POST", { level: "reuse", story: story() }))) as OneShotEstimateDto).toMatchObject({ usd: null, partial: true })
    })
})

describe("o que o mestre faz à mão", () => {
    it("vale igual, e uma mudança depois de pronto só aparece como Ajustar", async () => {
        await seedPlan()
        await start({ story: null })
        await settle()
        expect((await checkScripts()).scriptReady).toBe(true)
        const before = asked()
        // Ele muda o resumo da sessão no plano: o roteiro pede um ajuste, e nada é refeito.
        const saved = (await CampaignPlans.findOne({ campaignId: world.id }).lean()) as unknown as { nodes: { kind: string; summary: string }[] }
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: saved.nodes.map((node) => (node.kind === "session" ? { ...node, summary: "Outra chegada." } : node)) }, $inc: { revision: 1 } })
        expect(stages(await load())).toMatchObject({ scripts: "adjust" })
        expect((await start({ story: null }, 409)).code).toBe("NOTHING_TO_DO")
        expect(asked()).toEqual(before)
    })
    it("a proposta que já existe não é refeita ao começar de novo", async () => {
        await start()
        await settle()
        await onRun("cancel")
        storyAi.generate.mockClear()
        await start({ story: story({ idea: "Outra coisa." }) })
        expect(await settle()).toMatchObject({ next: "story" })
        expect(storyAi.generate).not.toHaveBeenCalled()
        expect((await structures().findOne({}))!.config.idea).toBe("Uma noite em Ravena.")
    })
})

describe("acesso e sigilo", () => {
    it("é só do mestre, mesmo para quem tem `*`, e só na one-shot", async () => {
        const attempts: [string, string, unknown?][] = [["", "GET"], ["estimate", "POST", { level: "reuse", story: null }], ["start", "POST", { level: "reuse", story: story(), limitUsd: null }], ["continue", "POST", {}], ["budget", "POST", { limitUsd: 1 }], ["cancel", "POST", {}]]
        for (const [path, method, body] of attempts) {
            await read(call(path, method, body, { as: U.A }), 403)
            state.permissions = ["*", "campaigns.play"]
            await read(call(path, method, body, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(call(path, method, body), 404)
            state.realUserId = undefined
        }
        await read(call("nada", "POST", {}), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { format: "campaign" } })
        await read(call(""), 409)
        await start({}, 409)
        expect(await oneShotRuns().countDocuments({})).toBe(0)
    })
    it("a aventura one-shot só é lida: sem próximo passo, sem IA, sem marca e sem rodada (DND-182)", async () => {
        await seedPlan()
        // O tipo não muda pelo modelo; a rodada é a de uma campanha, e não pode ser retomada daqui.
        await start({ story: null })
        const before = await oneShotRuns().findOne({})
        await CampaignModel.collection.updateOne({ _id: new Types.ObjectId(world.id) }, { $set: { kind: "adventure" } })
        vi.clearAllMocks()
        expect(await load()).toMatchObject({ canEdit: true, next: null, run: null, ai: { available: false, reason: null }, sessions: [{ title: "Noite 1", scriptReady: false }] })
        const refused: [string, unknown][] = [["estimate", { level: "reuse", story: null }], ["start", { level: "reuse", story: story(), limitUsd: null }], ["continue", {}], ["budget", { limitUsd: 1 }]]
        for (const [action, body] of refused) expect((await post(action, body, 409)).code, action).toBe("INVALID_STATE")
        expect(await oneShotRuns().findOne({})).toEqual(before)
        expect(await readyMarks().countDocuments({})).toBe(0)
        expect(asked()).toEqual({ story: 0, chapters: 0, scripts: 0, cast: 0 })
        expect(audit).not.toHaveBeenCalled()
        expect(publish).not.toHaveBeenCalled()

        for (const update of [{ $set: { format: "campaign" } }, { $unset: { format: 1 } }]) {
            await CampaignModel.collection.updateOne({ _id: new Types.ObjectId(world.id) }, update as never)
            await read(call(""), 409)
        }
        await CampaignModel.collection.updateOne({ _id: new Types.ObjectId(world.id) }, { $unset: { kind: 1 } })
    })
    it("na aventura, o elenco que não acompanhou o roteiro é calculado sem gravar nada (DND-182)", async () => {
        await seedPlan(add("Portão", "scene", "Noite 1"))
        const row = (name: string, count: number) => ({ id: randomUUID(), name, ref: null, count, role: "" })
        const [goblin, mira] = [row("Goblin", 2), row("Mira", 1)]
        const fight = { ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [goblin, mira] } as PrepContent
        const id = randomUUID()
        await read(scripts(`${P("Noite 1")}/blocks`, "POST", { id, sceneId: P("Portão"), index: null, content: fight }))
        await load()
        const cast = () => castMembers().find({}).sort({ _id: 1 }).toArray()
        const seen = async () => (await cast()).map((doc) => [doc.name, doc.scripted]).sort()
        expect(await seen()).toEqual([["Goblin", 2], ["Mira", 1]])
        // O roteiro muda sem ninguém abrir o elenco: um participante muda, um sai e dois entram.
        await sessionBlocks().updateOne({ _id: id }, { $set: { "content.participants": [{ ...goblin, count: 3 }, row("Lobo", 1), row("Urso", 1)] } } as never)
        await readyMarks().deleteMany({})
        const type = (update: object) => CampaignModel.collection.updateOne({ _id: new Types.ObjectId(world.id) }, update)
        await type({ $set: { kind: "adventure" } })
        vi.clearAllMocks()
        const before = { cast: await cast(), entries: await JournalEntries.find({}).lean(), plan: await CampaignPlans.find({}).lean() }

        const { sessions } = await load()
        // A resposta é a do roteiro de agora, e não a das duas linhas guardadas.
        expect(sessions[0]).toMatchObject({ scriptReady: true, tableReady: false })
        expect(sessions[0]!.pending).toContainEqual({ kind: "cast", state: "missing", count: 3 })
        expect({ cast: await cast(), entries: await JournalEntries.find({}).lean(), plan: await CampaignPlans.find({}).lean() }).toEqual(before)
        expect(await readyMarks().countDocuments({})).toBe(0)
        expect(audit).not.toHaveBeenCalled()

        // Numa one-shot jogável, a mesma leitura acerta o elenco guardado.
        await type({ $unset: { kind: 1 } })
        await load()
        expect(await seen()).toEqual([["Goblin", 3], ["Lobo", 1], ["Urso", 1]])
    })
    it("a campanha arquivada só consulta, e o arquivamento no meio encerra a rodada", async () => {
        await seedPlan()
        await start({ story: null })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect((await start({}, 409)).code).toBe("ARCHIVED")
        await oneShotRuns().updateMany({}, { $set: { next: 0 } })
        await sweepOneShots({ schedule: false })
        expect(await load()).toMatchObject({ canEdit: false, run: { state: "failed" } })
        expect(asked().scripts).toBe(0)
    })
    it("começar pede uma ideia ou um material, e a IA desligada é dita antes", async () => {
        await start({ story: null }, 400)
        chapterAi.available = false
        expect((await start({}, 409)).code).toBe("AI_UNAVAILABLE")
        expect(await load()).toMatchObject({ needsStory: true, next: "start", ai: { available: false } })
    })
    it("evento, auditoria e resposta não levam a ideia nem os nomes, e só o mestre é avisado", async () => {
        const idea = "O segredo da baronesa."
        await start({ story: story({ idea }) })
        await settle()
        const events = publish.mock.calls.filter(([, name]) => name === "campaigns.oneshot.changed")
        expect(events.length).toBeGreaterThan(0)
        for (const [channels, , payload] of events) {
            expect(payload).toEqual({ campaignId: world.id })
            expect(JSON.stringify(channels)).toContain(U.gm)
            expect(JSON.stringify(channels)).not.toContain(U.A)
        }
        const mine = audit.mock.calls.filter(([row]) => row.entidade === "PreparacaoOneShot")
        expect(mine.length).toBeGreaterThan(0)
        expect(JSON.stringify(mine)).not.toContain("baronesa")
        expect(JSON.stringify(await load())).not.toContain("baronesa")
    })
})
