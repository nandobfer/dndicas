import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { DivergencesDto } from "@/features/campaigns/divergence/dto"
import { CampaignModel } from "@/features/campaigns/models"
import { chapterParts } from "@/features/campaigns/models/chapters"
import { divergenceDecisions, divergenceReadings, divergenceRuns } from "@/features/campaigns/models/divergences"
import { encounters } from "@/features/campaigns/models/encounters"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { reconcileApplications, reconcileGuards, reconcileItems, reconcileRuns, reconcileShelf } from "@/features/campaigns/models/reconcile"
import { analyses, items } from "@/features/campaigns/models/session-analysis"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { Scenes } from "@/features/campaigns/models/scenes"
import { structureStages } from "@/features/campaigns/models/structure"
import type { PlanChanges } from "@/features/campaigns/plan/schema"
import type { ReconcileDto, ReconcileTargetDto } from "@/features/campaigns/reconcile/dto"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { divergencesRoute } from "@/features/campaigns/server/divergence/route"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { editPlan } from "@/features/campaigns/server/plan/plan"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { loadMaster } from "@/features/campaigns/server/materials/access"
import { recoverReconcile } from "@/features/campaigns/server/reconcile/recovery"
import { applyItems } from "@/features/campaigns/server/reconcile/apply"
import { readReconcile } from "@/features/campaigns/server/reconcile/queries"
import { decide as decideOnServer } from "@/features/campaigns/server/reconcile/review"
import { reconcileRoute } from "@/features/campaigns/server/reconcile/route"
import { holdReconcileWorker } from "@/features/campaigns/server/reconcile/wake"
import { sweepReconcile } from "@/features/campaigns/server/reconcile/worker"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { add, all, connect, P, plan } from "../plan/build"
import { resetChapters } from "../chapters/mocks"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { addEntry, caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"
import { agent, ai, asked, fixedOf, prompts, turnToGuide } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
const api = caller("reconcile", reconcileRoute as unknown as Handler)
const playApi = caller("plays", playsRoute as unknown as Handler)
const divergences = caller("divergences", divergencesRoute as unknown as Handler)
const scriptApi = caller("session-prep", sessionPrepRoute as unknown as Handler)
const T = 1_700_000_000_000
const MAP = "c00000000000000000000001"
const [ONE, TWO] = [P("Noite 1"), P("Noite 2")]
let brakka: string

type Brief = NonNullable<PlanChanges["brief"]>[number]
const part = (name: string, text: string, over: Partial<Brief> = {}): Brief => ({ id: P(name), section: "situation", title: name, text, entryId: null, ways: [], requires: [], ...over })
const script = (name: string, scene: string, content: Partial<PrepBlock["content"]> & { kind: PrepBlock["content"]["kind"] }, over: Partial<PrepBlock> = {}) => {
    const { id, ...block }: PrepBlock = { id: P(name), sessionId: TWO, sceneId: P(scene), order: 0, content: { ...emptyBlock(content.kind, name), ...content } as PrepBlock["content"], trace: [], alerts: [], edited: false, locked: false, removed: false, suggestion: null, revision: 1, ...over }
    return { _id: id, campaignId: world.id, updatedAt: T, ...block }
}
const ref = () => ({ type: "entry" as const, id: brakka })
const enemy = (name: string) => [{ id: P(`linha ${name}`), name: "Brakka", ref: ref(), count: 1, role: "" }]

beforeEach(async () => {
    resetChapters()
    ai.answer = turnToGuide
    ai.before = null
    for (const hold of [holdAnalysisWorker, holdDivergenceWorker, holdReconcileWorker]) hold(true)
    await Promise.all([divergenceRuns(), divergenceReadings(), divergenceDecisions(), plays(), items(), analyses(), structureStages(), sessionPreps(), sessionVersions(), sessionBlocks(), chapterParts(), encounters(), reconcileRuns(), reconcileItems(), reconcileGuards(), reconcileApplications(), reconcileShelf()].map((rows) => rows.deleteMany({} as never)))
    await Promise.all([AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), JournalEntries.deleteMany({}), JournalMoments.deleteMany({})])
    brakka = (await addEntry({ kind: "npc", title: "Brakka" })).id
    await Scenes.deleteMany({})
    await Scenes.create({ _id: MAP, campaignId: world.id, name: "Ponte", mapId: P("mapa"), mapVersionId: P("versão"), revision: 1, createdBy: U.gm, updatedBy: U.gm })
    const prepared = { status: "prepared" as const }
    await CampaignPlans.create({
        campaignId: world.id,
        ...plan(
            add("A cripta", "chapter", null, prepared),
            add("Noite 1", "session", "A cripta", prepared),
            add("Portão", "scene", "Noite 1", prepared),
            add("Noite 2", "session", "A cripta", prepared),
            add("Ponte", "scene", "Noite 2", { ...prepared, summary: "Brakka, o inimigo, fecha a ponte.", involved: [brakka], sceneId: MAP }),
            add("Mercado", "scene", "Noite 2", { ...prepared, summary: "Compras.", requires: [all("Ponte")] }),
            add("Noite 3", "session", "A cripta", { summary: "Brakka, o inimigo, volta.", involved: [brakka] }),
            add("A guerra", "chapter", null, { ...prepared, brief: [part("Cerco", "Brakka, o inimigo, cerca a vila.", { entryId: brakka }), part("Traição", "O inimigo Brakka trai a rainha.", { entryId: brakka }), part("Praga", "A praga chega.")] }),
            add("O trono", "chapter", null, { summary: "Brakka, o inimigo, toma o trono.", involved: [brakka] }),
            connect("Ponte", "Mercado"),
        ),
        revision: 1,
        editedAt: new Date(),
        updatedBy: U.gm,
    })
    await sessionBlocks().insertMany([
        script("Emboscada", "Ponte", { kind: "encounter", type: "combat", objective: "O inimigo Brakka quer o mapa.", participants: enemy("Emboscada") } as never),
        script("Carta", "Ponte", { kind: "clue", truth: "Brakka é inimigo do rei.", ref: ref() } as never, { order: 1, locked: true }),
        script("Cerveja", "Mercado", { kind: "development", text: "Cheira a cerveja." } as never),
    ])
    await chapterParts().insertOne({ _id: P("Traição"), campaignId: world.id, chapterId: P("A guerra"), at: 0, kind: "situation", status: "approved", locked: true, last: null, edit: null, updatedAt: T } as never)
})

const load = () => read(api("")) as Promise<ReconcileDto>
const post = async (path: string, data: unknown, status = 200, over: object = {}) => read(api(path, "POST", data, over), status) as Promise<ReconcileDto & { code: string }>
const sweep = async () => {
    await reconcileRuns().updateMany({}, { $set: { next: 0 } })
    await sweepReconcile({ schedule: false })
}
const ALL = () => [TWO, P("A guerra")]
const propose = async (places = ALL(), status = 202) => post("propose", { places }, status, { rev: (await load()).run.revision })
const target = (dto: ReconcileDto, title: string) => dto.targets.find((row) => row.title === title)!
const seen = ({ id, stamp }: Pick<ReconcileTargetDto, "id" | "stamp">) => ({ id, stamp })
const decide = async (action: string, titles: string[], more: object = {}, status = 200) => {
    const dto = await load()
    return post("decide", { action, items: titles.map((title) => seen(target(dto, title))), ...more }, status)
}
const apply = async (titles: string[], status = 200, over: object = {}) => {
    const dto = await load()
    return post("apply", { items: titles.map((title) => seen(target(dto, title))) }, status, over)
}
const undo = async (overwrite: string[] = [], status = 200) => {
    const [last] = (await load()).applications
    return post(`undo/${last!.id}`, { stamp: last!.undo!.stamp, overwrite }, status)
}

/** Joga a sessão 1 pela rota real; o que muda no mundo entra como a revisão gravaria. */
async function play() {
    const dto = (await read(playApi("", "POST", { sessionId: ONE }), 201)) as { play: { id: string } }
    await read(playApi(`${dto.play.id}/end`, "POST", {}))
    await plays().updateOne({ _id: dto.play.id }, { $set: { startedAt: T, endedAt: T + 1, scenes: { [P("Portão")]: { mark: "done", at: T } } } as never })
    const entry = (await JournalEntries.findById(brakka).lean())!
    const layer = (status: string) => ({ kind: "npc", draft: { ...entry.draft, status }, visibility: { mode: "master", memberIds: [] } })
    await JournalMoments.collection.insertOne({ campaignId: world.id, entryId: brakka, session: dto.play.id, startedAt: T, closed: true, readers: [], now: layer("alive"), before: layer("missing") } as never)
    return dto.play.id
}
/** Tudo o que os ajustes poderiam tocar, na ordem dos ids. */
async function everything() {
    const doc = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
    const blocks = await sessionBlocks().find({ campaignId: world.id }).sort({ _id: 1 }).toArray()
    return JSON.parse(JSON.stringify({ nodes: [...doc.nodes].sort((a, b) => a.id.localeCompare(b.id)), paths: doc.paths, story: doc.story, blocks: blocks.map(({ updatedAt: _at, revision: _revision, ...block }) => block) })) as { nodes: { id: string; title: string; brief: Brief[]; summary: string; sceneId: string | null }[]; paths: unknown[]; blocks: { _id: string; content: Record<string, unknown> }[] }
}
const nodeIn = (value: Awaited<ReturnType<typeof everything>>, title: string) => value.nodes.find((row) => row.id === P(title))
const blockIn = (value: Awaited<ReturnType<typeof everything>>, name: string) => value.blocks.find((row) => row._id === P(name))
const pastOf = async () => JSON.stringify([await plays().find({}).toArray(), await JournalEntries.find({}).lean(), await JournalMoments.find({}).lean()])

describe("cenário da issue", () => {
    it("adapta a sessão 2 e o capítulo 2, deixa o resto idêntico, e desfazer devolve o original", async () => {
        await play()
        const [before, past] = [await everything(), await pastOf()]
        const first = await load()
        expect(first.scope).toEqual([TWO, P("A cripta")])
        expect(first.context.map((row) => row.title).sort()).toEqual(["Noite 3", "O trono"])
        expect(target(first, "Carta").hold).toBe("locked")
        expect(target(first, "Traição").hold).toBe("locked")
        expect(ai.generate).not.toHaveBeenCalled()

        await propose()
        await sweep()
        // O Mercado depende da Ponte: é avaliado e fica como está. O travado vai como fixo, e o que a história não alcançou nem é pedido.
        expect(asked()).toEqual(["Cerco", "Cerveja", "Emboscada", "Mercado", "Ponte"])
        expect(target(await load(), "Mercado").item).toMatchObject({ action: "keep" })
        expect(prompts().flatMap(fixedOf).map((row) => row.title)).toEqual(expect.arrayContaining(["Carta", "Traição"]))
        expect(prompts().join()).not.toMatch(/Noite 3|O trono/)
        expect(await everything()).toEqual(before)
        const ready = await load()
        expect(ready.run).toMatchObject({ state: "ready", left: 0 })
        const bridge = target(ready, "Ponte")
        expect(bridge).toMatchObject({ mine: true, resources: ["map", "cast", "encounter"], now: { summary: "Brakka, o inimigo, fecha a ponte." }, item: { state: "open", action: "adapt", reason: "Brakka agora guia o grupo.", fields: { summary: "Brakka, o guia, fecha a ponte." } } })
        expect(ready.causes.find((row) => row.mark === bridge.item!.evidence[0])).toMatchObject({ title: "Brakka", facts: [expect.objectContaining({ title: expect.stringContaining("Brakka") })] })

        for (const title of ["Ponte", "Emboscada", "Cerco"]) await decide("accept", [title])
        await decide("accept", ["Mercado", "Cerveja"])
        const done = await apply(["Ponte", "Emboscada", "Cerco", "Mercado", "Cerveja"])
        const after = await everything()
        expect(nodeIn(after, "Ponte")).toEqual({ ...nodeIn(before, "Ponte"), summary: "Brakka, o guia, fecha a ponte." })
        expect(blockIn(after, "Emboscada")!.content).toEqual({ ...blockIn(before, "Emboscada")!.content, objective: "O guia Brakka quer o mapa." })
        expect(nodeIn(after, "A guerra")!.brief.map((row) => row.text)).toEqual(["Brakka, o guia, cerca a vila.", "O inimigo Brakka trai a rainha.", "A praga chega."])
        for (const title of ["Noite 3", "O trono", "Noite 1", "Portão", "Mercado", "A cripta"]) expect(nodeIn(after, title)).toEqual(nodeIn(before, title))
        for (const name of ["Carta", "Cerveja"]) expect(blockIn(after, name)).toEqual(blockIn(before, name))
        expect(await pastOf()).toBe(past)
        expect(done.applications[0]).toMatchObject({ kind: "apply", planVersion: expect.any(Number), sessionVersions: [{ sessionId: TWO }], undo: { back: 5, edited: [], stuck: [] } })
        expect(done.targets.filter((row) => !row.hold)).toEqual([])

        const back = await undo()
        expect(await everything()).toEqual(before)
        expect(await pastOf()).toBe(past)
        expect(back.applications[0]).toMatchObject({ undone: { left: 0 }, undo: null })
        expect(target(back, "Ponte").item).toMatchObject({ state: "open" })
    })

    it("adaptar e desfazer não responde à dúvida de cena que a sugestão pendente da pista tem", async () => {
        const letter = () => sessionBlocks().findOne({ _id: P("Carta") })
        const { content } = (await letter())!
        const piece = (title: string) => ({ content: { ...content, title }, trace: [], alerts: ["scene"] })
        const suggestion = { ...piece("Outra carta"), reason: "alternative", more: [piece("Outra carta (continuação)")] }
        await sessionBlocks().updateOne({ _id: P("Carta") }, { $set: { locked: false, alerts: ["scene"], suggestion } as never })
        await play()
        await propose([TWO])
        await sweep()
        const before = await everything()
        await decide("accept", ["Carta"])
        await apply(["Carta"])
        expect(await letter()).toMatchObject({ content: { truth: "Brakka é guia do rei." }, suggestion })
        await undo()
        expect(await everything()).toEqual(before)

        await read(scriptApi(`${TWO}/blocks/${P("Carta")}`, "POST", { type: "suggestion", use: true }, { rev: (await letter())!.revision }))
        const used = await sessionBlocks().find({ "content.title": /^Outra carta/ } as never).toArray()
        expect(used.map((row) => row.alerts)).toEqual([["scene"], ["scene"]])
    })

    it("a comparação deixa de contar o que foi tratado, e volta a contar se desfizer", async () => {
        await play()
        const counted = async () => ((await read(divergences(""))) as DivergencesDto).divergences.flatMap((row) => row.affected.filter((item) => item.impact === "review" && !item.handled).map((item) => item.unitId))
        expect(await counted()).toContain(P("Cerco"))
        await propose()
        await sweep()
        await decide("accept", ["Cerco"])
        await apply(["Cerco"])
        expect(await counted()).not.toContain(P("Cerco"))
        expect(await counted()).toContain(P("Ponte"))
        await undo()
        expect(await counted()).toContain(P("Cerco"))
    })
})

describe("acesso e pedidos", () => {
    it("é só do mestre, e campanha arquivada só consulta", async () => {
        const attempts: [string, string, unknown?][] = [["", "GET"], ["propose", "POST", { places: [TWO] }], ["another", "POST", {}], ["decide", "POST", {}], ["apply", "POST", {}], [`undo/${randomUUID()}`, "POST", {}], ["reuse", "POST", {}]]
        for (const [path, method, data] of attempts) {
            await read(api(path, method, data, { as: U.A }), 403)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, data, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, data), 404)
            state.realUserId = undefined
        }
        await play()
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load()).toMatchObject({ canEdit: false })
        expect((await propose([TWO], 409)).code).toBe("ARCHIVED")
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("sem nada pendente, não cobra; com as mesmas entradas, não pede de novo", async () => {
        expect((await propose([TWO], 400)).code).toBe("NOTHING_TO_DO")
        await play()
        const operation = op()
        for (let i = 0; i < 2; i++) await post("propose", { places: ALL() }, 202, { rev: 0, operation })
        await sweep()
        const paid = prompts().length
        const items = await reconcileItems().find({}).sort({ _id: 1 }).toArray()
        await propose()
        await sweep()
        expect(prompts()).toHaveLength(paid)
        expect(await reconcileItems().find({}).sort({ _id: 1 }).toArray()).toEqual(items)
    })

    it("o aviso leva só a campanha, e a auditoria, nenhum texto", async () => {
        await play()
        await propose()
        await sweep()
        await decide("accept", ["Ponte"])
        await apply(["Ponte"])
        const events = publish.mock.calls.filter(([, name]) => name === "campaigns.reconcile.changed")
        expect(events.length).toBeGreaterThan(0)
        for (const [channels, , payload] of events) expect([channels, payload]).toEqual([[expect.stringContaining(U.gm)], { campaignId: world.id }])
        expect(JSON.stringify(audit.mock.calls.filter(([row]) => row.entidade === "AjustesPreparacao"))).not.toMatch(/Brakka|ponte/)
        const saved = await AuditLog.find({ collectionName: "AjustesPreparacao" }).lean()
        expect(saved).toMatchObject([{ documentId: world.id, userId: U.gm, details: { depois: { action: "aplicar", adaptados: 1 } } }])
        expect(JSON.stringify(saved)).not.toMatch(/Brakka|ponte/)
        expect(ai.generate.mock.calls[0]![0]).toMatchObject({ consumption: { origin: "campaign-reconcile" }, endUser: U.gm })
    })

    it("sem agente, o pedido é recusado com motivo", async () => {
        await play()
        agent.available = false
        expect((await propose(ALL(), 409)).code).toBe("AGENT_UNAVAILABLE")
    })
})

describe("o que a IA devolve", () => {
    it("item, campo ou acontecimento inventado não vira proposta", async () => {
        await play()
        ai.answer = (item) => ({ item: item.item, action: "adapt", why: "x", causes: ["C9"], fields: [{ field: "1", text: "Outro" }] })
        await propose()
        await sweep()
        for (const title of ["Ponte", "Emboscada", "Cerco"]) expect(target(await load(), title).item).toMatchObject({ action: "none", fields: {} })
        ai.answer = (item) => ({ ...turnToGuide(item), item: "T99" })
        await reconcileItems().deleteMany({})
        await structureStages().deleteMany({})
        await propose()
        await sweep()
        expect(target(await load(), "Ponte").item!.action).toBe("none")
        expect((await decide("accept", ["Ponte"], {}, 400)).code).toBe("INVALID_DECISION")
    })

    it("pedir outra leva a recusada e a orientação, e guarda as duas", async () => {
        await play()
        await propose()
        await sweep()
        await decide("reject", ["Ponte"])
        ai.answer = (item) => ({ ...turnToGuide(item), fields: [{ field: "2", text: "Brakka abre a ponte." }] })
        const dto = await load()
        await post("another", { item: seen(target(dto, "Ponte")), guidance: "Sem pedágio" }, 202, { rev: dto.run.revision })
        await sweep()
        expect(prompts().at(-1)).toMatch(/Sem pedágio/)
        expect(prompts().at(-1)).toContain("Brakka, o guia, fecha a ponte.")
        expect(target(await load(), "Ponte").item).toMatchObject({ state: "open", turn: 2, fields: { summary: "Brakka abre a ponte." } })
    })

    it("uma cena é um escopo: só o que está nela é lido", async () => {
        await play()
        await propose([P("Mercado")])
        await sweep()
        expect(asked()).toEqual(["Cerveja", "Mercado"])
        const dto = await load()
        expect(target(dto, "Mercado")).toMatchObject({ sceneId: P("Mercado"), item: expect.any(Object) })
        expect(target(dto, "Cerveja")).toMatchObject({ sceneId: P("Mercado"), item: expect.any(Object) })
        for (const title of ["Ponte", "Emboscada"]) expect(target(dto, title)).toMatchObject({ sceneId: P("Ponte"), item: null })
    })

    it("interrompida logo depois de guardar a alternativa, a rodada já terminou: nada é pedido nem pago de novo", async () => {
        await play()
        await propose([TWO])
        await sweep()
        const dto = await load()
        const paid = prompts().length
        ai.answer = (item) => ({ ...turnToGuide(item), fields: [{ field: "2", text: "Brakka abre a ponte." }] })
        ai.before = () => {
            ai.before = null
            // O primeiro aviso depois da resposta sai logo após a gravação: é aí que o processo cai.
            publish.mockImplementationOnce(async () => void (await reconcileRuns().updateMany({ state: "running" }, { $set: { claim: "morto", until: Date.now() - 1, next: 0 } })))
        }
        await post("another", { item: seen(target(dto, "Ponte")), guidance: "" }, 202, { rev: dto.run.revision })
        await sweep()
        await recoverReconcile()
        await sweep()
        expect(prompts()).toHaveLength(paid + 1)
        const after = await load()
        expect(after.run).toMatchObject({ state: "ready" })
        expect(target(after, "Ponte").item).toMatchObject({ turn: 2, fields: { summary: "Brakka abre a ponte." } })
    })

    it("uma falha no meio não perde o que já veio, e o reinício retoma de onde parou", async () => {
        await play()
        ai.before = (prompt) => {
            if (prompt.includes("A guerra")) throw new Error("503")
        }
        await propose()
        await sweep()
        expect(target(await load(), "Ponte").item).toMatchObject({ action: "adapt" })
        expect((await load()).run.state).toBe("running")
        ai.before = null
        const paid = prompts().filter((prompt) => prompt.includes("Noite 2")).length
        await reconcileRuns().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, next: 0 } })
        expect(await recoverReconcile()).toBe(1)
        await vi.waitFor(async () => expect((await reconcileRuns().findOne({ _id: world.id }))?.state).toBe("ready"))
        expect(target(await load(), "Cerco").item).toMatchObject({ action: "adapt" })
        expect(prompts().filter((prompt) => prompt.includes("Noite 2"))).toHaveLength(paid)
    })

    it("o que o mestre decide enquanto a IA responde vale mais que a resposta", async () => {
        await play()
        ai.before = async () => {
            ai.before = null
            await decide("accept", ["Ponte"], { fields: { summary: "Do meu jeito." } })
        }
        await propose([TWO])
        await sweep()
        expect(target(await load(), "Ponte").item).toMatchObject({ state: "accepted", edited: true, fields: { summary: "Do meu jeito." } })
    })
})

describe("decisões", () => {
    beforeEach(async () => {
        await play()
        await propose()
        await sweep()
    })

    it("o texto do mestre não entra no aceite em lote, só um a um", async () => {
        const dto = await load()
        expect(dto.targets.filter((row) => row.mine && !row.hold).map((row) => row.title).sort()).toEqual(["Cerco", "Mercado", "Ponte"])
        expect((await decide("accept", ["Ponte", "Emboscada"], {}, 400)).code).toBe("INVALID_DECISION")
        await sessionPreps().insertOne({ _id: TWO, campaignId: world.id, wrote: [{ id: P("Ponte"), title: "Ponte", summary: "Brakka, o inimigo, fecha a ponte." }] } as never)
        await decide("accept", ["Ponte", "Emboscada"])
        expect((await load()).targets.filter((row) => row.item?.state === "accepted")).toHaveLength(2)
    })

    it("manter encerra a pendência até o fato mudar, e dá para reabrir", async () => {
        const kept = await decide("keep", ["Cerco"])
        expect(target(kept, "Cerco")).toBeUndefined()
        expect(kept.kept.map((row) => row.title)).toEqual(["Cerco"])
        await JournalMoments.collection.updateOne({}, { $set: { "now.draft.status": "dead" } })
        expect(target(await load(), "Cerco")).toBeTruthy()
        const again = await decide("keep", ["Cerco"])
        expect(target(await post("decide", { action: "reopen", items: again.kept.map(seen) }), "Cerco")).toBeTruthy()
    })

    it("protegido não recebe proposta nem muda, e continua visível para desproteger", async () => {
        const safe = await decide("protect", ["Ponte"])
        expect(target(safe, "Ponte").hold).toBe("protected")
        expect((await decide("accept", ["Ponte"], {}, 409)).code).toBe("REVISION_CONFLICT")
        // A história muda e outra rodada roda: o protegido vai só como fixo, e continua igual.
        const before = nodeIn(await everything(), "Ponte")
        await JournalMoments.collection.updateOne({}, { $set: { "now.draft.status": "dead" } })
        ai.generate.mockClear()
        await propose()
        await sweep()
        expect(asked()).not.toHaveLength(0)
        expect(asked()).not.toContain("Ponte")
        expect(nodeIn(await everything(), "Ponte")).toEqual(before)
        expect(target(await decide("unprotect", ["Ponte"]), "Ponte").hold).toBeNull()
    })

    it("editado depois da proposta vira conflito: só entra com o texto que o mestre escolher", async () => {
        await decide("accept", ["Ponte"])
        const old = await load()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].summary": "Brakka sumiu." }, $inc: { revision: 1 } }, { arrayFilters: [{ "node.id": P("Ponte") }] })
        const dto = await load()
        expect(target(dto, "Ponte").item).toMatchObject({ clashes: ["summary"], base: { summary: "Brakka, o inimigo, fecha a ponte." } })
        expect((await post("apply", { items: [seen(target(old, "Ponte"))] }, 409)).code).toBe("REVISION_CONFLICT")
        expect((await apply(["Ponte"], 409)).code).toBe("ITEM_CHANGED")
        await decide("accept", ["Ponte"], { fields: { summary: "Brakka, o guia, sumiu." } })
        await apply(["Ponte"])
        expect(nodeIn(await everything(), "Ponte")!.summary).toBe("Brakka, o guia, sumiu.")
    })

    it("a cena que foi à mesa ou foi jogada entre a proposta e a aplicação não muda, e nada é gravado pela metade", async () => {
        await decide("accept", ["Ponte"])
        await decide("accept", ["Emboscada"])
        await decide("accept", ["Cerco"])
        const before = await everything()
        await plays().insertOne({ _id: randomUUID(), campaignId: world.id, sessionId: TWO, title: "Noite 2", chapter: "", status: "open", scenes: {}, clues: {}, current: { sceneId: P("Ponte"), at: T }, versions: [{ version: null, at: T, summary: "" }], recordings: [], operations: [], revision: 1, startedAt: T + 10, endedAt: null, createdBy: U.gm } as never)
        expect(target(await load(), "Ponte").hold).toBe("live")
        expect((await apply(["Cerco", "Ponte"], 409)).code).toBe("ITEM_HELD")
        expect(await everything()).toEqual(before)
        await plays().updateMany({ sessionId: TWO }, { $set: { current: { sceneId: null, at: T }, scenes: { [P("Ponte")]: { mark: "done", at: T } } } as never })
        expect(target(await load(), "Ponte")).toBeUndefined()
        await apply(["Cerco"])
        expect(nodeIn(await everything(), "Ponte")).toEqual(nodeIn(before, "Ponte"))
    })

    it("repetir ou mandar duas vezes ao mesmo tempo aplica uma só", async () => {
        await decide("accept", ["Ponte"])
        const body = { items: [seen(target(await load(), "Ponte"))] }
        const operation = op()
        const twice = await Promise.all([0, 1].map(() => api("apply", "POST", body, { operation })))
        expect(twice.map((response) => response.status)).toEqual([200, 200])
        await post("apply", body, 200, { operation })
        expect((await post("apply", body, 409)).code).toBe("REVISION_CONFLICT")
        expect(await reconcileApplications().countDocuments({})).toBe(1)
        expect(await CampaignPlanVersions.countDocuments({ kind: "reconcile" })).toBe(1)
    })

    const correct = () => JournalMoments.collection.updateOne({}, { $set: { "now.draft.status": "missing" } })
    it("um fato corrigido no diário entre abrir e aplicar derruba a proposta", async () => {
        await decide("accept", ["Ponte"])
        const before = await everything()
        const items = [seen(target(await load(), "Ponte"))]
        const run = mongoose.connection.transaction.bind(mongoose.connection)
        const start = vi.spyOn(mongoose.connection, "transaction").mockImplementationOnce(async (...args) => {
            await correct()
            return run(...args)
        })
        expect((await post("apply", { items }, 409)).code).toBe("REVISION_CONFLICT")
        start.mockRestore()
        expect(await everything()).toEqual(before)
    })

    it("e também se a correção entrar com a aplicação já em andamento", async () => {
        await decide("accept", ["Ponte"])
        const before = await everything()
        const items = [seen(target(await load(), "Ponte"))]
        const update = JournalEntries.updateMany.bind(JournalEntries)
        // A aplicação já leu o fato antigo quando a correção é gravada.
        const hold = vi.spyOn(JournalEntries, "updateMany").mockImplementationOnce(((...args: Parameters<typeof update>) => correct().then(() => update(...args))) as never)
        expect((await post("apply", { items }, 409)).code).toBe("REVISION_CONFLICT")
        expect(hold).toHaveBeenCalled()
        hold.mockRestore()
        expect(await everything()).toEqual(before)
        expect(await reconcileApplications().countDocuments({})).toBe(0)
    })

    it("a divergência descartada com a aplicação já em andamento não justifica mais a mudança, nem no primeiro descarte", async () => {
        await decide("accept", ["Ponte"])
        const before = await everything()
        const dto = await load()
        const items = [seen(target(dto, "Ponte"))]
        const { key } = target(dto, "Ponte").causes[0]!
        expect(await divergenceDecisions().countDocuments({})).toBe(0)
        const campaign = JSON.stringify(await CampaignModel.findById(world.id).lean())
        const update = CampaignModel.updateOne.bind(CampaignModel)
        // A aplicação já leu a divergência como válida quando o descarte é gravado.
        const hold = vi.spyOn(CampaignModel, "updateOne").mockImplementationOnce(((...args: Parameters<typeof update>) =>
            read(divergences("verdicts", "POST", { key, verdict: "dismissed" }, { rev: 0 })).then(() => update(...args))) as never)
        expect((await post("apply", { items }, 409)).code).toBe("REVISION_CONFLICT")
        hold.mockRestore()
        expect(await divergenceDecisions().findOne({})).toMatchObject({ verdict: "dismissed", revision: 1 })
        expect(await everything()).toEqual(before)
        expect(await reconcileApplications().countDocuments({})).toBe(0)
        expect(JSON.stringify(await CampaignModel.findById(world.id).lean())).toBe(campaign)
    })

    it("sem auditoria, nada é aplicado; repetir a mesma operação aplica e audita uma vez", async () => {
        await decide("accept", ["Ponte"])
        const before = await everything()
        const body = { items: [seen(target(await load(), "Ponte"))] }
        const operation = op()
        const create = vi.spyOn(AuditLog, "create").mockRejectedValueOnce(new Error("sem banco"))
        await post("apply", body, 502, { operation })
        create.mockRestore()
        expect(await everything()).toEqual(before)
        expect(await reconcileApplications().countDocuments({})).toBe(0)
        const twice = await Promise.all([0, 1].map(() => api("apply", "POST", body, { operation })))
        expect(twice.map((response) => response.status)).toEqual([200, 200])
        expect(await AuditLog.countDocuments({ collectionName: "AjustesPreparacao" })).toBe(1)
        await undo()
        expect((await AuditLog.find({ collectionName: "AjustesPreparacao" }).sort({ _id: 1 }).lean()).map((row) => (row.details as { depois: { action: string } }).depois.action)).toEqual(["aplicar", "desfazer"])
    })

    it("aplicar uma parte deixa o resto pendente, ligado pelo mesmo acontecimento", async () => {
        await decide("accept", ["Ponte"])
        const dto = await apply(["Ponte"])
        const [mark] = dto.applications[0]!.marks[0]!.marks
        expect(target(dto, "Emboscada").causes.map((cause) => cause.mark)).toContain(mark)
        expect(dto.places.find((row) => row.id === TWO)!.pending).toBe(3)
    })

    it("desfazer mostra o que foi editado depois e só muda se o mestre escolher", async () => {
        await decide("accept", ["Ponte"])
        await decide("accept", ["Emboscada"])
        await apply(["Ponte", "Emboscada"])
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].summary": "Escrevi depois." }, $inc: { revision: 1 } }, { arrayFilters: [{ "node.id": P("Ponte") }] })
        expect((await load()).applications[0]!.undo).toMatchObject({ back: 1, edited: [{ id: `${P("Ponte")}:summary`, now: "Escrevi depois." }] })
        const dto = await undo()
        const after = await everything()
        expect(nodeIn(after, "Ponte")!.summary).toBe("Escrevi depois.")
        expect(blockIn(after, "Emboscada")!.content.objective).toBe("O inimigo Brakka quer o mapa.")
        expect(dto.applications[0]!.undone).toMatchObject({ left: 1 })
        expect((await post(`undo/${dto.applications[0]!.id}`, { stamp: "0".repeat(16), overwrite: [] }, 409)).code).toBe("INVALID_STATE")
    })

    it("o que foi jogado depois de aplicar não volta", async () => {
        await decide("accept", ["Ponte"])
        await apply(["Ponte"])
        await plays().insertOne({ _id: randomUUID(), campaignId: world.id, sessionId: TWO, title: "Noite 2", chapter: "", status: "closed", scenes: { [P("Ponte")]: { mark: "done", at: T } }, clues: {}, current: { sceneId: null, at: T }, versions: [{ version: null, at: T, summary: "" }], recordings: [], operations: [], revision: 1, startedAt: T + 10, endedAt: T + 11, createdBy: U.gm } as never)
        expect((await load()).applications[0]!.undo!.stuck).toMatchObject([{ title: "Ponte" }])
        await undo()
        expect(nodeIn(await everything(), "Ponte")!.summary).toBe("Brakka, o guia, fecha a ponte.")
    })
})

describe("arquivar e reaproveitar", () => {
    const ENCOUNTER = () => ({ _id: P("Emboscada"), campaignId: world.id, sessionId: TWO, target: "medium", terrain: "normal", initiative: "auto", units: [{ key: "u" }], party: [], waves: [], areas: [], alternatives: [{ id: P("Fuga"), kind: "retreat", title: "Fogem", condition: "", how: "", consequences: "", minutes: 10, waveId: null, origin: "master", edited: false }], notes: "", revision: 3, started: null, outcome: null, runs: [], updatedAt: T })
    beforeEach(async () => {
        await play()
        // A carta travada impediria arquivar a ponte.
        await sessionBlocks().updateOne({ _id: P("Carta") }, { $set: { locked: false } })
        await encounters().insertOne(ENCOUNTER() as never)
        ai.answer = (item) => (item.canArchive && item.fields[0]!.text === "Ponte" ? { item: item.item, action: "archive", why: "Sem função.", causes: item.causes.map((row) => row.code) } : turnToGuide(item))
        await propose([TWO])
        await sweep()
    })

    it("a cena sai do plano com o que ligava a ela, fica guardada, e desfazer devolve tudo", async () => {
        const before = await everything()
        const dto = await load()
        expect(target(dto, "Ponte").item).toMatchObject({ action: "archive", effects: expect.arrayContaining([expect.stringContaining("Mercado")]) })
        expect(target(dto, "Emboscada").item).toMatchObject({ action: "keep" })
        await decide("accept", ["Ponte"])
        const done = await apply(["Ponte"])
        expect(nodeIn(await everything(), "Ponte")).toBeUndefined()
        expect(done.reusable).toMatchObject([{ from: "shelf", kind: "scene", title: "Ponte", why: "archived", resources: ["map", "cast", "encounter"] }])
        await undo()
        expect(await everything()).toEqual(before)
        expect(await reconcileShelf().countDocuments({})).toBe(0)
        expect(await encounters().findOne({ _id: P("Emboscada") })).toMatchObject({ units: [{ key: "u" }], alternatives: [{ title: "Fogem" }] })
    })

    it("um trecho ou um caminho incluído em outra janela não sai sem o mestre conferir", async () => {
        await decide("accept", ["Ponte"])
        const refused = async (change: () => Promise<unknown>) => {
            const items = [seen(target(await load(), "Ponte"))]
            await change()
            expect((await post("apply", { items }, 409)).code).toBe("REVISION_CONFLICT")
            const dto = await load()
            expect(target(dto, "Ponte").item).toMatchObject({ state: "open", reopened: true })
            expect((await apply(["Ponte"], 409)).code).toBe("ITEM_CHANGED")
            expect(nodeIn(await everything(), "Ponte")).toBeTruthy()
            return target(dto, "Ponte").item!.effects.join()
        }
        expect(await refused(() => sessionBlocks().insertOne(script("Bilhete", "Ponte", { kind: "development", text: "Escrito agora." } as never, { order: 2, edited: true })))).toContain("“Bilhete”")
        await decide("accept", ["Ponte"])
        expect(target(await load(), "Ponte").item).toMatchObject({ state: "accepted", reopened: false })
        const path = connect("Mercado", "Ponte")
        expect(await refused(() => CampaignPlans.updateOne({ campaignId: world.id }, { $push: { paths: (path as Extract<typeof path, { type: "connect" }>).path }, $inc: { revision: 1 } }))).toContain("O caminho de “Mercado” para “Ponte”")
        await decide("accept", ["Ponte"])
        await apply(["Ponte"])
        expect((await reconcileShelf().findOne({}))!.blocks.map((row) => row.content.title)).toContain("Bilhete")
    })

    it("duas cenas da mesma dependência voltam com ela; mudada depois, a escolha é do mestre", async () => {
        const requires = (groups: unknown[]) => CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].requires": groups }, $inc: { revision: 1 } }, { arrayFilters: [{ "node.id": P("A guerra") }] })
        const needs = async () => (nodeIn(await everything(), "A guerra") as unknown as { requires: unknown[] }).requires
        await requires([all("Ponte", "Mercado")])
        ai.answer = (item) => ({ item: item.item, action: item.canArchive && item.kind !== "Encontro" && ["Ponte", "Mercado"].includes(item.fields[0]!.text) ? "archive" : "keep", why: "Sem função.", causes: item.causes.map((row) => row.code) })
        await reconcileItems().deleteMany({})
        await structureStages().deleteMany({})
        await propose([TWO])
        await sweep()
        const before = await everything()
        const archive = async () => {
            for (const title of ["Ponte", "Mercado"]) await decide("accept", [title])
            await apply(["Ponte", "Mercado"])
            expect(await needs()).toEqual([])
        }
        await archive()
        expect((await load()).applications[0]!.undo).toMatchObject({ back: 2, edited: [], stuck: [] })
        await undo()
        expect(await everything()).toEqual(before)

        await archive()
        await requires([all("Noite 1")])
        const id = `requires:${P("A guerra")}`
        expect((await load()).applications[0]!.undo).toMatchObject({ back: 2, edited: [{ id, title: "A guerra", label: "Dependências", before: "Todos de: Ponte, Mercado", after: "Nenhuma", now: "Todos de: Noite 1" }] })
        const left = await undo()
        expect(left.applications[0]!.undone).toMatchObject({ left: 1 })
        expect(await needs()).toEqual([all("Noite 1")])

        await requires([all("Ponte", "Mercado")])
        await archive()
        await requires([all("Noite 1")])
        await undo([id])
        expect(await everything()).toEqual(before)

        // Trocada por outra de mesmo nome com a confirmação aberta: o resumo é igual, mas a escolha era sobre a de antes.
        await archive()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].title": "Portão" } }, { arrayFilters: [{ "node.id": P("Noite 3") }] })
        await requires([all("Portão")])
        const [open] = (await load()).applications
        await requires([all("Noite 3")])
        const [now] = (await load()).applications
        expect(now!.undo!.edited).toEqual(open!.undo!.edited)
        expect((await post(`undo/${open!.id}`, { stamp: open!.undo!.stamp, overwrite: [id] }, 409)).code).toBe("REVISION_CONFLICT")
        expect(await needs()).toEqual([all("Noite 3")])
    })

    it("mudar um trecho e arquivar a cena dele de uma vez também volta por inteiro", async () => {
        const before = await everything()
        await decide("accept", ["Emboscada"], { fields: { objective: "Brakka espera o grupo." } })
        await decide("accept", ["Ponte"])
        await apply(["Emboscada", "Ponte"])
        expect((await reconcileShelf().findOne({}))!.blocks.find((row) => row.id === P("Emboscada"))!.content).toMatchObject({ objective: "Brakka espera o grupo." })
        expect((await load()).applications[0]!.undo).toMatchObject({ stuck: [], edited: [] })
        await undo()
        expect(await everything()).toEqual(before)
    })

    it("reaproveitar cria uma cópia com os mesmos recursos numa sessão preparada, e desfazer a tira", async () => {
        await decide("accept", ["Ponte"])
        await apply(["Ponte"])
        const before = await everything()
        const id = (await load()).reusable[0]!.id
        expect((await post("reuse", { source: { from: "shelf", id }, sessionId: P("Noite 3"), sceneId: null }, 400)).code).toBe("INVALID_STATE")
        const operation = op()
        const body = { source: { from: "shelf", id }, sessionId: TWO, sceneId: null }
        await post("reuse", body, 200, { operation })
        await post("reuse", body, 200, { operation })
        const after = await everything()
        const copies = after.nodes.filter((row) => row.title === "Ponte")
        expect(copies).toMatchObject([{ sceneId: MAP }])
        expect(copies[0]!.id).not.toBe(P("Ponte"))
        const blocks = after.blocks.filter((row) => !before.blocks.some((other) => other._id === row._id))
        expect(blocks.map((row) => row.content.title).sort()).toEqual(["Carta", "Emboscada"])
        expect(await encounters().findOne({ _id: blocks.find((row) => row.content.title === "Emboscada")!._id })).toMatchObject({ sessionId: TWO, started: null, outcome: null, alternatives: [{ title: "Fogem", minutes: 10 }] })
        await undo()
        expect((await everything()).nodes).toEqual(before.nodes)
        expect(await reconcileShelf().countDocuments({})).toBe(1)
    })

    it("a cópia reaproveitada que muda de novo com a confirmação aberta pede outra conferência", async () => {
        await decide("accept", ["Ponte"])
        await apply(["Ponte"])
        await post("reuse", { source: { from: "shelf", id: (await load()).reusable[0]!.id }, sessionId: TWO, sceneId: null })
        const write = (summary: string) => CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].summary": summary }, $inc: { revision: 1 } }, { arrayFilters: [{ "node.title": "Ponte" }] })
        await write("Mexi uma vez.")
        const [open] = (await load()).applications
        expect(open!.undo!.edited).toHaveLength(1)
        await write("Mexi de novo.")
        expect((await post(`undo/${open!.id}`, { stamp: open!.undo!.stamp, overwrite: [open!.undo!.edited[0]!.id] }, 409)).code).toBe("REVISION_CONFLICT")
        expect((await everything()).nodes.find((row) => row.title === "Ponte")!.summary).toBe("Mexi de novo.")
    })

    it("um encontro pulado na mesa vai para outra cena sem mexer no de origem", async () => {
        await plays().updateMany({}, { $set: { [`scenes.${P("Ponte")}`]: { mark: "skipped", at: T } } })
        const before = await everything()
        const dto = await load()
        expect(dto.reusable.map((row) => [row.kind, row.title, row.why])).toEqual([["scene", "Ponte", "skipped"], ["encounter", "Emboscada", "skipped"]])
        await post("reuse", { source: { from: "plan", id: P("Emboscada") }, sessionId: TWO, sceneId: P("Mercado") })
        const after = await everything()
        expect(after.nodes).toEqual(before.nodes)
        expect(blockIn(after, "Emboscada")).toEqual(blockIn(before, "Emboscada"))
        expect(after.blocks.filter((row) => row.content.title === "Emboscada")).toHaveLength(2)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(async () => {
        fresh()
        await play()
    })

    it("a rodada conta uma vez, com a espera separada da execução", async () => {
        await propose()
        await sweep()
        expect(results("reconcile.run")).toEqual({ ok: 1 })
        expect(preparation("requests_total")).toEqual({ "reconcile.run/batch": 1 })
        expect(preparation("wait_seconds_count")).toEqual({ "reconcile.run": 1 })
        expect(preparation("operation_duration_seconds_count", "reconcile.run")).toEqual({ "": 1 })
        expect(preparation("resumes_total")).toEqual({})
    })

    it("a que caiu no meio é retomada e ainda tem um só desfecho, contado desde o início", async () => {
        await propose()
        const from = Date.now() - 600_000
        await reconcileRuns().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, next: 0, metered: { round: 1, at: from } } })
        await sweep()
        expect(results("reconcile.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "reconcile.run/interrupted": 1 })
        expect(preparation("operation_duration_seconds_sum")["reconcile.run"]).toBeGreaterThanOrEqual(600)
    })

    it("cada tentativa que falha não é uma falha: só a última encerra", async () => {
        ai.before = () => {
            throw new Error("503")
        }
        await propose()
        for (let i = 0; i < 8; i++) await sweep()
        expect((await load()).run.state).toBe("failed")
        expect(results("reconcile.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "reconcile.run/provider": 1 })
    })

    it("aplicar parte e aplicar tudo são separados, e a repetição do pedido não conta", async () => {
        await propose([TWO])
        await sweep()
        await decide("accept", ["Ponte"])
        const dto = await load()
        const operation = op()
        for (let i = 0; i < 2; i++) await post("apply", { items: [seen(target(dto, "Ponte"))] }, 200, { operation })
        expect([results("reconcile.apply_part"), results("reconcile.apply_all")]).toEqual([{ ok: 1 }, {}])
        // A carta fixada, na mesma cena, continuou como estava.
        expect(preparation("items_total", "reconcile")).toEqual({ preserved: 1 })
        await decide("accept", ["Emboscada"])
        await apply(["Emboscada"])
        expect([results("reconcile.apply_part"), results("reconcile.apply_all")]).toEqual([{ ok: 1 }, { ok: 1 }])
        expect(results("reconcile.decide")).toEqual({ ok: 2 })
        expect(preparation("suggestions_total")).toEqual({ "reconcile/accepted": 2 })
        await undo()
        expect(results("reconcile.undo")).toEqual({ ok: 1 })
    })

    it("ajustar o texto da IA e recusar são decisões diferentes; a recusa do pedido não é defeito", async () => {
        await propose([TWO])
        await sweep()
        await decide("accept", ["Ponte"], { fields: { summary: "Do meu jeito." } })
        await decide("reject", ["Emboscada"])
        expect(preparation("suggestions_total")).toEqual({ "reconcile/adjusted": 1, "reconcile/discarded": 1 })
        await post("decide", { action: "accept", items: [{ id: target(await load(), "Ponte").id, stamp: "0".repeat(16) }] }, 409)
        expect(results("reconcile.decide")).toEqual({ ok: 2, conflict: 1 })
    })

    it("D3: o ciclo vai do primeiro pedido até zerar os lugares pedidos, uma vez, e o fixado não o segura", async () => {
        await propose([TWO])
        await sweep()
        const from = Date.now() - 7_200_000
        await reconcileRuns().updateMany({}, { $set: { "cycle.from": from } })
        await propose([P("A guerra")])
        await sweep()
        expect((await reconcileRuns().findOne({}))!.cycle).toEqual({ from, places: [TWO, P("A guerra")] })
        const titles = (await load()).targets.filter((row) => !row.hold).map((row) => row.title)
        await decide("keep", titles.slice(1))
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
        await decide("keep", titles.slice(0, 1))
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeGreaterThanOrEqual(7_200)
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        await load()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
    })

    const keep = (rows: ReconcileTargetDto[]) => post("decide", { action: "keep", items: rows.map(seen) })
    /** Já valeu, mas a resposta ainda não foi montada. */
    const keepUnanswered = async (rows: ReconcileTargetDto[]) => {
        const master = await loadMaster(world.id, U.gm)
        const acted = await decideOnServer(master, op(), { action: "keep", items: rows.map(seen) } as never)
        return () => readReconcile(master, acted)
    }
    const waitingNow = async () => (await load()).targets.filter((row) => !row.hold)

    it("D3: a resposta da decisão que zera encerra o ciclo, e outra janela que leia antes dela não muda isso", async () => {
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        await reconcileRuns().updateMany({}, { $set: { "cycle.from": Date.now() - 7_200_000 } })
        const answer = await keepUnanswered(open)
        expect(await waitingNow()).toEqual([])
        expect((await reconcileRuns().findOne({}))!.cycle).toBeDefined()
        await answer()
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        await Promise.all([load(), load()])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeGreaterThanOrEqual(7_200)
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeLessThan(7_260)
    })

    it("D3: duas janelas que decidem ao mesmo tempo o que faltava encerram o ciclo uma vez, com tempo", async () => {
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        await Promise.all([keep(open.slice(0, 1)), keep(open.slice(1))])
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
    })

    it("D3: se outra decisão resolve o resto antes da resposta da primeira, o ciclo encerra uma vez, com a hora da última", async () => {
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        const first = await keepUnanswered(open.slice(0, 1))
        const second = await keepUnanswered(open.slice(1))
        const { cycle } = (await reconcileRuns().findOne({}))!
        expect(cycle!.solved!.map((row) => row.ids.length)).toEqual([1, open.length - 1])
        // Uma hora entre as duas decisões, para a diferença aparecer.
        await reconcileRuns().updateMany({}, { $set: { "cycle.solved.1.at": cycle!.solved![0]!.at + 3_600_000 } })
        await first()
        await second()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeGreaterThanOrEqual(3_600)
    })

    /** Faz `run` com o relógio adiantado em uma hora. */
    async function anHourLater(run: () => Promise<unknown>) {
        const now = Date.now.bind(Date)
        const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + 3_600_000)
        try {
            await run()
        } finally {
            clock.mockRestore()
        }
    }

    it("D3: a decisão posterior fora do que foi pedido não aumenta o tempo do ciclo", async () => {
        await propose()
        await sweep()
        const open = await waitingNow()
        await reconcileRuns().updateMany({}, { $set: { "cycle.places": [P("A guerra")], "cycle.from": Date.now() - 7_200_000 } })
        const answer = await keepUnanswered(open.filter((row) => row.title === "Cerco"))
        await anHourLater(() => keepUnanswered(open.filter((row) => row.title !== "Cerco")))
        // As duas ficaram guardadas no ciclo, a de fora por último.
        const { solved } = (await reconcileRuns().findOne({}))!.cycle!
        expect(solved!.map((row) => row.ids.length)).toEqual([1, open.length - 1])
        expect(solved![1]!.at - solved![0]!.at).toBeGreaterThanOrEqual(3_600_000)
        await answer()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeGreaterThanOrEqual(7_200)
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeLessThan(7_260)
    })

    it("D3: proteger depois um item já resolvido também não aumenta o tempo do ciclo", async () => {
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        await reconcileRuns().updateMany({}, { $set: { "cycle.from": Date.now() - 7_200_000 } })
        const answer = await keepUnanswered(open.filter((row) => row.title !== "Emboscada"))
        await keepUnanswered(open.filter((row) => row.title === "Emboscada"))
        const solved = seen(await kept("Emboscada"))
        const master = await loadMaster(world.id, U.gm)
        await anHourLater(() => decideOnServer(master, op(), { action: "protect", items: [solved] } as never))
        await answer()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeGreaterThanOrEqual(7_200)
        expect(preparation("reconcile_cycle_seconds_sum")[""]).toBeLessThan(7_260)
    })

    it("D3: arquivar a cena leva a outra pendência que estava nela, e a aplicação encerra com tempo", async () => {
        await sessionBlocks().updateOne({ _id: P("Carta") }, { $set: { locked: false } })
        ai.answer = (item) => (item.canArchive && item.fields[0]!.text === "Ponte" ? { item: item.item, action: "archive", why: "Sem função.", causes: item.causes.map((row) => row.code) } : turnToGuide(item))
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        expect(open.map((row) => row.title)).toEqual(expect.arrayContaining(["Ponte", "Emboscada"]))
        const others = open.filter((row) => !["Ponte", "Emboscada", "Carta"].includes(row.title))
        if (others.length) await keep(others)
        await decide("accept", ["Ponte"])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
        await apply(["Ponte"])
        expect(await waitingNow()).toEqual([])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
    })

    it("D3: a decisão que caiu no meio não prende o ciclo para sempre", async () => {
        await propose([TWO])
        await sweep()
        await reconcileRuns().updateMany({}, { $set: { "cycle.places": [P("lugar que saiu")], "cycle.acting": [{ id: "a", from: Date.now() }] } })
        await load()
        expect((await reconcileRuns().findOne({}))!.cycle).toBeDefined()
        await reconcileRuns().updateMany({}, { $set: { "cycle.acting": [{ id: "a", from: Date.now() - 600_000 }] } })
        await load()
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it("a decisão recusada não deixa marca no ciclo", async () => {
        await propose([TWO])
        await sweep()
        await post("decide", { action: "keep", items: [{ id: target(await load(), "Ponte").id, stamp: "0".repeat(16) }] }, 409)
        expect((await reconcileRuns().findOne({}))!.cycle).toEqual({ from: expect.any(Number), places: [TWO], acting: [] })
    })

    /** As operações do banco que `run` faz dentro da transação, por coleção. */
    async function inTransaction(run: () => Promise<unknown>) {
        const seen: string[] = []
        const names = ["find", "findOne", "findOneAndUpdate", "updateOne", "updateMany", "replaceOne", "insertOne", "deleteOne", "bulkWrite"] as const
        const proto = mongoose.mongo.Collection.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
        const spies = names.map((name) => {
            const original = proto[name]!
            return vi.spyOn(proto, name).mockImplementation(function (this: { collectionName: string }, ...args: unknown[]) {
                if (args.some((arg) => (arg as { session?: unknown } | undefined)?.session)) seen.push(`${this.collectionName}.${name}`)
                return original.apply(this, args)
            })
        })
        try {
            await run()
        } finally {
            for (const spy of spies) spy.mockRestore()
        }
        return seen
    }

    it("com a coleta ligada, decidir e aplicar fazem na transação exatamente o que fazem com ela desligada", async () => {
        await propose([TWO])
        await sweep()
        await decide("accept", ["Ponte"])
        const cycle = (await reconcileRuns().findOne({}))!.cycle
        const both = async () => [await inTransaction(() => apply(["Ponte"])), await inTransaction(async () => keep([target(await load(), "Emboscada")]))]
        const on = await both()
        expect(on.flat().length).toBeGreaterThan(10)
        expect(on.flat()).not.toContain("campaign_reconcile_runs.findOne")
        // O mesmo trabalho outra vez, sem a coleta.
        await undo()
        await post("decide", { action: "reopen", items: [seen(await kept("Emboscada"))] })
        await decide("accept", ["Ponte"])
        await reconcileRuns().updateMany({}, { $set: { cycle } })
        telemetry.configure({ enabled: false })
        expect(await both()).toEqual(on)
    })
    const kept = async (title: string) => (await load()).kept.find((row) => row.title === title)! as never

    it("a coleta que falha não impede a decisão nem a aplicação, e só a medida se perde", async () => {
        await propose([TWO])
        await sweep()
        await decide("accept", ["Ponte"])
        const proto = mongoose.mongo.Collection.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
        const failed: string[] = []
        const spies = ["findOne", "updateOne"].map((name) => {
            const original = proto[name]!
            return vi.spyOn(proto, name).mockImplementation(function (this: { collectionName: string }, ...args: unknown[]) {
                if (this.collectionName !== "campaign_reconcile_runs" || !JSON.stringify(args).includes("cycle")) return original.apply(this, args)
                failed.push(name)
                return Promise.reject(Object.assign(new Error("operation exceeded time limit"), { code: 50 }))
            })
        })
        await apply(["Ponte"])
        await keep(await waitingNow())
        expect(await waitingNow()).toEqual([])
        for (const spy of spies) spy.mockRestore()
        expect(failed).toEqual(expect.arrayContaining(["findOne", "updateOne"]))
        expect(results("reconcile.apply_part")).toEqual({ ok: 1 })
        expect(results("reconcile.decide")).toEqual({ ok: 2 })
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
        // A leitura seguinte fecha o ciclo, sem tempo.
        await load()
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it("não conseguir encerrar o ciclo também não muda a resposta da decisão", async () => {
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        const proto = mongoose.mongo.Collection.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
        const original = proto.updateOne!
        const spy = vi.spyOn(proto, "updateOne").mockImplementation(function (this: unknown, ...args: unknown[]) {
            return JSON.stringify(args[1]) === '{"$unset":{"cycle":1}}' ? Promise.reject(new Error("sem banco")) : original.apply(this, args)
        })
        const answer = await keep(open)
        spy.mockRestore()
        expect(answer.targets.filter((row) => !row.hold)).toEqual([])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it("D3: a decisão parcial seguida da edição que zera não gera tempo", async () => {
        await propose([TWO])
        await sweep()
        const open = await waitingNow()
        // Tudo da cena Ponte fica esperando; o resto é decidido.
        const bridge = (row: ReconcileTargetDto) => ["Ponte", "Emboscada"].includes(row.title)
        const { revision } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        await keep(open.filter((row) => !bridge(row)))
        expect((await reconcileRuns().findOne({}))!.cycle).toMatchObject({ from: expect.any(Number), places: [TWO] })
        await editPlan(world.id, U.gm, revision, op(), [{ type: "remove", id: P("Ponte") }])
        expect(await waitingNow()).toEqual([])
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it.each([["decisão"], ["aplicação"]])("D3: a %s parcial não leva o crédito da edição que zera antes da resposta dela", async (kind) => {
        await propose([TWO])
        await sweep()
        const rest = (await waitingNow()).filter((row) => !["Ponte", "Emboscada"].includes(row.title))
        const { revision } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        let answer = () => load()
        if (kind === "decisão") answer = await keepUnanswered(rest.length ? rest : [target(await load(), "Emboscada")])
        else {
            if (rest.length) await keep(rest)
            await decide("accept", ["Emboscada"])
            const master = await loadMaster(world.id, U.gm)
            const acted = await applyItems(master, op(), { items: [seen(target(await load(), "Emboscada"))] })
            answer = () => readReconcile(master, acted)
        }
        expect((await waitingNow()).map((row) => row.title)).toContain("Ponte")
        // Outra aba tira a Ponte, a última que esperava, com a resposta ainda por montar.
        await editPlan(world.id, U.gm, revision, op(), [{ type: "remove", id: P("Ponte") }])
        expect((await answer()).targets.filter((row) => !row.hold)).toEqual([])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
        await load()
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it("D3: aplicar o que faltava também encerra com tempo, e decidir fora do que foi pedido não", async () => {
        await propose()
        await sweep()
        const open = await waitingNow()
        await reconcileRuns().updateMany({}, { $set: { "cycle.places": [P("A guerra")] } })
        await keep(open.filter((row) => row.title !== "Cerco"))
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
        await decide("accept", ["Cerco"])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
        await apply(["Cerco"])
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({ "": 1 })
    })

    it("D3: a decisão fora do pedido não encerra com tempo um ciclo que já tinha zerado por outro caminho", async () => {
        await propose()
        await sweep()
        const open = await waitingNow()
        await reconcileRuns().updateMany({}, { $set: { "cycle.places": [P("lugar que saiu")] } })
        await keep(open.slice(0, 1))
        expect((await reconcileRuns().findOne({}))!.cycle).toBeDefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it("D3: se zerar por outro caminho, a leitura encerra o ciclo sem inventar um tempo", async () => {
        await propose([TWO])
        await sweep()
        await reconcileRuns().updateMany({}, { $set: { "cycle.places": [P("lugar que saiu")] } })
        await load()
        expect((await reconcileRuns().findOne({}))!.cycle).toBeUndefined()
        expect(preparation("reconcile_cycle_seconds_count")).toEqual({})
    })

    it("desligada, a rodada segue igual e nada é gravado para ela", async () => {
        telemetry.configure({ enabled: false })
        await propose([TWO])
        await sweep()
        const run = (await reconcileRuns().findOne({}))!
        expect([run.state, run.cycle, run.metered]).toEqual(["ready", undefined, undefined])
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })

    it("nenhum texto do plano, da IA ou do mestre sai na coleta", async () => {
        await propose()
        await sweep()
        await decide("accept", ["Ponte"], { fields: { summary: "Segredo do mestre." } })
        await apply(["Ponte"])
        expect(telemetry.render()).not.toMatch(new RegExp(`Brakka|Ponte|Segredo|${world.id}|${U.gm}`))
    })
})
