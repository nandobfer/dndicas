import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Assets } from "@/features/campaigns/models/media"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { Scenes } from "@/features/campaigns/models/scenes"
import { PLAN_LIMITS } from "@/features/campaigns/plan/constants"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import type { CampaignPlanDto, PlanEditDto, PlanVersionDetailDto, PlanVersionDto } from "@/features/campaigns/plan/types"
import { planRoute } from "@/features/campaigns/server/plan/route"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { audit, publish, state, U } from "../world/mocks"
import { addEntry, caller, editEntry, happen, journal, op, prep, read, setupWorld, world, type Handler } from "../world/fixture"
import { add, all, connect, move, P, remove, update } from "./build"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)

setupWorld()

const api = caller("plan", planRoute as unknown as Handler)
type Options = Parameters<typeof api>[3]
const load = (options: Options = {}) => read(api("", "GET", undefined, options)) as Promise<CampaignPlanDto>
const edit = (rev: number, commands: PlanCommand[], status = 200, options: Options = {}) => read(api("commands", "POST", { commands }, { rev, ...options }), status) as Promise<PlanEditDto & { error: string; code: string }>
const versions = () => read(api("versions")) as Promise<PlanVersionDto[]>
const version = (n: number) => read(api(`versions/${n}`)) as Promise<PlanVersionDetailDto>
const save = (rev: number, body: unknown, status = 201) => read(api("versions", "POST", body, { rev }), status) as Promise<CampaignPlanDto & { code: string }>
const restore = (rev: number, n: number, status = 200) => read(api(`versions/${n}/restore`, "POST", {}, { rev }), status) as Promise<CampaignPlanDto>
const titles = (plan: Pick<CampaignPlanDto, "nodes">) => plan.nodes.map((node) => node.title).sort()
const party = { visibility: { mode: "party", memberIds: [] } }
const addFact = (title: string, over: Record<string, unknown> = {}) => addEntry({ kind: "event", title, body: "Aconteceu assim.", happened: true, ...party, ...over })
const chapters = [add("a", "chapter"), add("b", "chapter"), add("a1", "session", "a")]

describe("acesso", () => {
    const calls: [string, string, unknown?][] = [["", "GET"], ["commands", "POST", { commands: [add("x", "chapter")] }], ["versions", "GET"], ["versions/1", "GET"], ["versions", "POST", { kind: "original" }], ["versions/1/restore", "POST", {}]]

    it.each(calls)("%s %s é só do mestre, mesmo para quem tem `*`", async (path, method, body) => {
        await edit(0, chapters)
        await save(1, { kind: "manual", name: "Base" })
        const rev = 1
        await read(api(path, method, body, { as: U.A, rev }), 403)
        state.permissions = ["*", "campaigns.play"]
        await read(api(path, method, body, { as: U.A, rev }), 403)
        await read(api(path, method, body, { as: U.admin, rev }), 404)
        state.realUserId = U.admin
        await read(api(path, method, body, { rev }), 404)
        state.realUserId = undefined
        expect(await load()).toMatchObject({ revision: 1, originalVersion: null })
    })

    it("campanha arquivada é só consulta", async () => {
        await edit(0, chapters)
        await save(1, { kind: "manual", name: "Base" })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load()).toMatchObject({ canEdit: false, revision: 1 })
        expect((await version(1)).nodes).toHaveLength(3)
        expect((await edit(1, [remove("a")], 409)).code).toBe("ARCHIVED")
        await save(1, { kind: "original" }, 409)
        await restore(1, 1, 409)
    })

    it("caminho e método desconhecidos não existem, e a resposta não fica em cache", async () => {
        await read(api("nada"), 404)
        await read(api("versions/1/apagar", "POST", {}), 404)
        expect((await api("")).headers.get("Cache-Control")).toBe("private, no-store")
    })
})

describe("sigilo", () => {
    it("o jogador não recebe nada do plano, e o aviso leva só a campanha, ao mestre", async () => {
        const npc = await addEntry({ title: "Strahd", ...party })
        publish.mockClear()
        audit.mockClear()
        await edit(0, [add("Traição no castelo", "chapter", null, { summary: "O jantar é uma armadilha", involved: [npc.id] })])
        expect(publish.mock.calls).toEqual([[[`private-campaigns-u-${U.gm}`], "campaigns.plan.changed", { campaignId: world.id }]])
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Traição|jantar/)
        expect(audit.mock.calls[0]![0]).toMatchObject({ entidade: "PlanoCampanha", depois: { actions: { add: 1 }, revision: 1 } })
        for (const path of ["entries", `entries/${npc.id}`, "search?q=castelo", "chronology", "state"]) {
            const response = await journal(path, "GET", undefined, { as: U.A })
            expect(await response.text(), path).not.toMatch(/Traição|jantar/)
        }
    })
})

describe("edição", () => {
    it("começa vazio, grava em lote e devolve o que o plano cita", async () => {
        expect(await load()).toMatchObject({ revision: 0, nodes: [], facts: [], canEdit: true, originalVersion: null })
        const npc = await addEntry({ title: "Ismark" })
        const image = await Assets.create({ campaignId: world.id, createdBy: U.gm, memberId: "m", name: "Ponte", mime: "image/webp", size: 1, key: "k", origin: "upload", status: "ready" })
        const scene = await Scenes.create({ campaignId: world.id, name: "Taverna", mapId: P("m"), mapVersionId: P("v"), revision: 1, createdBy: "x", updatedBy: "x" })
        const saved = await edit(0, [...chapters, update("a1", { involved: [npc.id], imageId: String(image._id), sceneId: String(scene._id) })])
        expect(saved.revision).toBe(1)
        expect(saved.entries).toMatchObject([{ id: npc.id, title: "Ismark" }])
        expect(saved.images).toMatchObject([{ name: "Ponte", thumbnailUrl: expect.stringContaining(`/media/${image._id}/thumbnail`) }])
        expect(saved.scenes).toMatchObject([{ name: "Taverna", thumbnailUrl: expect.stringContaining("/thumbnail") }])
        expect({ ...(await load()), savedRevision: 1 }).toEqual(saved)
    })

    it("um comando inválido não grava nada", async () => {
        await edit(0, chapters)
        expect((await edit(1, [update("a", { title: "Mudou" }), move("a1", null)], 400)).code).toBe("INVALID_PLAN")
        expect(await edit(1, [update("a", { requires: [all("b")] }), update("b", { requires: [all("a")] })], 400)).toMatchObject({ code: "IMPOSSIBLE_DEPENDENCY", error: expect.stringContaining("“a” exige “b”, que exige “a”") })
        await read(api("commands", "POST", { commands: [{ type: "apagar-tudo" }] }, { rev: 1 }), 400)
        expect(await load()).toMatchObject({ revision: 1 })
        expect(titles(await load())).toEqual(["a", "a1", "b"])
    })

    it("recusa referências de outra campanha e, como fato, o que não aconteceu; o que sumiu depois não trava", async () => {
        const foreign = await addEntry({ title: "De fora" }, { campaign: world.other })
        const draft = await addEntry({ kind: "event", title: "Ainda não", ...party })
        const scene = await Scenes.create({ campaignId: world.other, name: "x", revision: 1, createdBy: "x", updatedBy: "x" })
        const image = await Assets.create({ campaignId: world.other, createdBy: U.gm, memberId: "m", name: "x", mime: "image/webp", size: 1, key: "k", origin: "upload", status: "ready" })
        await edit(0, chapters)
        const clause = { id: P("cl"), text: "x", entryIds: [foreign.id] }
        for (const changes of [{ involved: [foreign.id] }, { entryId: foreign.id }, { entryId: draft.id }, { sceneId: String(scene._id) }, { imageId: String(image._id) }]) expect((await edit(1, [update("a1", changes)], 400)).code, JSON.stringify(changes)).toBe("INVALID_REFERENCE")
        expect((await edit(1, [add("m", "milestone", "a", { milestone: { conditions: [clause], choices: [], consequences: [] } })], 400)).code).toBe("INVALID_REFERENCE")
        const npc = await addEntry({ title: "Some logo" })
        await edit(1, [update("a1", { involved: [npc.id] })])
        await JournalEntries.updateOne({ _id: npc.id }, { $set: { deletedAt: new Date() } })
        const after = await edit(2, [update("a1", { title: "Renomeada" })])
        expect(after.nodes.find((node) => node.id === P("a1"))?.involved).toEqual([npc.id])
        expect(after.entries).toEqual([])
    })

    it("duas gravações da mesma revisão: uma vale e a outra recebe 409, também na primeira", async () => {
        for (const rev of [0, 1]) {
            const results = await Promise.all([api("commands", "POST", { commands: [add(`p${rev}`, "chapter")] }, { rev }), api("commands", "POST", { commands: [add(`q${rev}`, "chapter")] }, { rev })])
            expect(results.map((result) => result.status).sort()).toEqual([200, 409])
        }
        expect((await load()).nodes).toHaveLength(2)
        expect((await edit(1, [add("z", "chapter")], 409)).code).toBe("REVISION_CONFLICT")
    })

    it("a mesma operação repetida não duplica", async () => {
        const operation = op()
        await edit(0, chapters, 200, { operation })
        const again = await edit(0, chapters, 200, { operation })
        expect(again).toMatchObject({ revision: 1, savedRevision: 1 })
        expect(again.nodes).toHaveLength(3)
    })

    it("a resposta diz a revisão que gravou, mesmo quando a leitura já traz a de outra aba", async () => {
        await edit(0, chapters)
        // A outra aba grava entre o commit desta edição e a leitura que volta na resposta.
        publish.mockImplementationOnce(async () => void (await edit(2, [update("b", { title: "Da outra aba" })])))
        const saved = await edit(1, [update("a", { title: "Desta aba" })])
        expect(saved).toMatchObject({ revision: 3, savedRevision: 2 })
        expect(titles(saved)).toContain("Da outra aba")
        expect((await edit(saved.savedRevision, [update("b", { title: "Por cima" })], 409)).code).toBe("REVISION_CONFLICT")
        expect(titles(await load())).toContain("Da outra aba")
    })
})

describe("o que aconteceu", () => {
    it("vem do que foi marcado como acontecido, some ao desmarcar e fica na ordem da cronologia", async () => {
        const first = await addFact("A chegada", { timeline: { order: 2, label: "Dia 2" } })
        const second = await addFact("A névoa", { timeline: { order: 1, label: "Dia 1" } })
        const loose = await addFact("Sem data")
        await addEntry({ kind: "event", title: "Ainda não", ...party })
        // Pendente: o plano conta o texto que os jogadores leem.
        await JournalEntries.updateOne({ _id: first.id }, { $set: { "draft.title": "A chegada (revisada)", "draft.body": "Outro texto", dirty: true } })
        await edit(0, chapters)
        const plan = await edit(1, [update("a1", { entryId: first.id })])
        expect(plan.facts.map((fact) => [fact.title, fact.label])).toEqual([["A névoa", "Dia 1"], ["A chegada", "Dia 2"], ["Sem data", ""]])
        expect(plan.facts[1]!.excerpt).toBe("Aconteceu assim.")
        await happen(first.id, first.revision, false)
        const after = await load()
        expect(after.facts.map((fact) => fact.entryId)).toEqual([second.id, loose.id])
        expect(after.nodes.find((node) => node.id === P("a1"))?.entryId).toBe(first.id)
    })

    it("entrada só do mestre também acontece, com o texto dele, e entrada à vista não acontece sozinha", async () => {
        const own = await addEntry({ kind: "secret", title: "O pacto", body: "Ninguém viu.", happened: true })
        const open = await addEntry({ kind: "event", title: "O baile", ...party })
        await edit(0, chapters)
        expect((await load()).facts).toEqual([expect.objectContaining({ entryId: own.id, title: "O pacto", excerpt: "Ninguém viu.", masterOnly: true })])
        await happen(open.id, open.revision)
        const now = await edit(1, [update("a1", { entryId: open.id })])
        expect(now.facts.map((fact) => [fact.title, fact.masterOnly]).sort()).toEqual([["O baile", false], ["O pacto", true]])
        await editEntry(open.id, open.revision + 1, { kind: "event", title: "O baile" })
        expect((await load()).facts.find((fact) => fact.entryId === open.id)).toMatchObject({ masterOnly: true })
    })

    it("a visão geral mostra a próxima sessão que ainda não aconteceu", async () => {
        const overview = () => read(prep("overview"))
        expect((await overview()).nextSession).toBeNull()
        const fact = await addFact("Sessão 1")
        await edit(0, [...chapters, add("a2", "session", "a", { status: "prepared", summary: "O **castelo**" })])
        expect((await overview()).nextSession).toMatchObject({ id: P("a1"), title: "a1", chapter: "a", prepared: false })
        await edit(1, [update("a1", { entryId: fact.id })])
        expect((await overview()).nextSession).toEqual({ id: P("a2"), title: "a2", chapter: "a", prepared: true, summary: "O castelo" })
    })
})

describe("versões", () => {
    it("o original é definido uma vez, não muda e pode ser aberto", async () => {
        expect((await save(0, { kind: "original" }, 400)).code).toBe("INVALID_PLAN")
        await edit(0, chapters)
        expect((await save(1, { kind: "original" })).originalVersion).toBe(1)
        await edit(1, [update("a", { title: "Mudou" })])
        expect((await save(2, { kind: "original" }, 409)).code).toBe("ORIGINAL_SET")
        expect(titles(await version(1))).toEqual(["a", "a1", "b"])
        expect(await versions()).toMatchObject([{ version: 1, kind: "original", counts: { chapter: 2, session: 1 } }])
        expect((await versions())[0]).not.toHaveProperty("content")
    })

    it.each([["Agora", () => Promise.resolve([{ type: "set-current" as const, id: P("a1") }])], ["Aconteceu", async () => [update("a1", { entryId: (await addFact("Fato")).id })]]])("marcar “%s” fixa antes o plano como estava", async (_, commands) => {
        await edit(0, chapters)
        const plan = await edit(1, await commands())
        expect(plan.originalVersion).toBe(1)
        const original = await version(1)
        expect(original.currentNodeId).toBeNull()
        expect(original.nodes.every((node) => node.entryId === null)).toBe(true)
        await edit(2, [{ type: "set-current", id: P("b") }])
        expect(await versions()).toHaveLength(1)
    })

    it("a versão aberta traz os fatos ligados a ela, mesmo fora dos avulsos do plano de hoje", async () => {
        const old = await addFact("O pacto")
        await JournalEntries.collection.updateOne({ _id: new mongoose.Types.ObjectId(old.id) }, { $set: { createdAt: new Date("2020-01-01") } })
        await edit(0, [...chapters, update("a1", { entryId: old.id })])
        await save(1, { kind: "manual", name: "Com o pacto" })
        await edit(1, [remove("a1")])
        const row = await JournalEntries.collection.findOne({ _id: new mongoose.Types.ObjectId(old.id) })
        await JournalEntries.collection.insertMany(Array.from({ length: PLAN_LIMITS.facts }, () => ({ ...row, _id: new mongoose.Types.ObjectId(), operation: op(), createdAt: new Date() })))
        expect((await load()).facts.map((fact) => fact.entryId)).not.toContain(old.id)
        expect((await version(1)).facts).toContainEqual(expect.objectContaining({ entryId: old.id, title: "O pacto" }))
        await happen(old.id, old.revision, false)
        expect((await version(1)).facts.map((fact) => fact.entryId)).not.toContain(old.id)
    })

    it("restaurar guarda o plano de hoje e não apaga a história", async () => {
        const [first, second] = [await addFact("Um"), await addFact("Dois")]
        await edit(0, chapters)
        await save(1, { kind: "manual", name: "Antes da virada" })
        await edit(1, [add("novo", "chapter"), update("a1", { entryId: first.id }), update("novo", { entryId: second.id }), { type: "set-current", id: P("a1") }, update("a", { title: "Mudou" }), connect("a", "b")])
        const back = await restore(2, 1)
        expect(back.revision).toBe(3)
        expect(titles(back)).toEqual(["a", "a1", "b"])
        expect(back.paths).toEqual([])
        expect(back.nodes.find((node) => node.id === P("a1"))?.entryId).toBe(first.id)
        expect(back.currentNodeId).toBe(P("a1"))
        expect(back.facts.map((fact) => fact.entryId).sort()).toEqual([first.id, second.id].sort())
        const [latest] = await versions()
        expect(latest).toMatchObject({ kind: "restore" })
        expect(titles(await version(latest!.version))).toEqual(["Mudou", "a1", "b", "novo"])
        await restore(3, 99, 404)
        await restore(1, 1, 409)
    })

    it("guarda cópias ao excluir e ao retomar depois de parado, e limita só as automáticas", async () => {
        await edit(0, chapters)
        await edit(1, [update("a", { title: "a" })])
        expect(await versions()).toEqual([])
        await edit(2, [remove("b")])
        expect(await versions()).toMatchObject([{ kind: "auto", counts: { chapter: 2 } }])
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { editedAt: new Date(Date.now() - PLAN_LIMITS.idleMs - 1000) } })
        await edit(3, [update("a", { summary: "Voltei" })])
        expect(await versions()).toHaveLength(2)
        await save(4, { kind: "original" })
        await save(4, { kind: "manual", name: "Marco" })
        const at = new Date()
        await CampaignPlanVersions.insertMany(Array.from({ length: PLAN_LIMITS.autoVersions + 5 }, (_, i) => ({ campaignId: world.id, version: 100 + i, kind: "auto", content: { nodes: [], paths: [], arcs: [], currentNodeId: null }, createdBy: U.gm, createdAt: at })))
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { lastVersion: 200 } })
        await edit(4, [remove("a1")])
        const list = await versions()
        expect(list.filter((item) => item.kind === "auto")).toHaveLength(PLAN_LIMITS.autoVersions)
        expect(list.map((item) => item.kind)).toEqual(expect.arrayContaining(["original", "manual"]))
        expect(list[0]!.version).toBe(201)
    })
})

describe("história da campanha (DND-128)", () => {
    const story = (synopsis: string) => ({ synopsis, premise: "", context: "", tone: "", conflict: "", endings: [] })

    it("grava com o plano, devolve o que ela cita e recusa entrada de outra campanha", async () => {
        const npc = await addEntry()
        await edit(0, [{ type: "set-story", story: story(`O [duque](#diario:npc:${npc.id}) mente.`) }])
        const saved = await load()
        expect(saved.story?.synopsis).toContain(npc.id)
        expect(saved.entries.map((entry) => entry.id)).toEqual([npc.id])
        const foreign = await addEntry({}, { campaign: world.other })
        expect((await edit(1, [{ type: "set-story", story: story(`[Outro](#diario:npc:${foreign.id})`) }], 400)).code).toBe("INVALID_REFERENCE")
    })

    it("restaurar uma versão de antes da história mantém a de hoje; uma versão com história volta com ela", async () => {
        await edit(0, chapters)
        await save(1, { kind: "manual", name: "Antiga" })
        await CampaignPlanVersions.updateOne({ campaignId: world.id, version: 1 }, { $unset: { "content.story": 1 } })
        await edit(1, [{ type: "set-story", story: story("Primeira") }])
        await save(2, { kind: "manual", name: "Com história" })
        await edit(2, [{ type: "set-story", story: story("Segunda") }])
        expect((await version(1)).story).toBeNull()
        expect((await restore(3, 1)).story?.synopsis).toBe("Segunda")
        expect((await restore(4, 2)).story?.synopsis).toBe("Primeira")
    })
})

describe("capítulo aprofundado (DND-129)", () => {
    const words = (length: number) => "ação ".repeat(length / 5)
    const brief = (name: string, blocks: number, text: string) => Array.from({ length: blocks }, (_, i) => ({ id: P(`${name}-${i}`), section: "situation" as const, title: "Cena", text, entryId: null, ways: [], requires: [] }))

    it("plano e versão de antes abrem e voltam sem os campos novos", async () => {
        await edit(0, chapters)
        await save(1, { kind: "manual", name: "Antiga" })
        const blank = { "nodes.$[].brief": 1, "nodes.$[].session": 1 }
        await CampaignPlans.collection.updateOne({ campaignId: new mongoose.Types.ObjectId(world.id) }, { $unset: blank })
        await CampaignPlanVersions.collection.updateOne({ campaignId: new mongoose.Types.ObjectId(world.id), version: 1 }, { $unset: Object.fromEntries(Object.keys(blank).map((key) => [`content.${key}`, 1])) })
        expect((await load()).nodes.every((node) => node.brief.length === 0 && node.session === null)).toBe(true)
        await edit(1, [update("a", { brief: brief("a", 1, "A porta.") }), update("a1", { session: { minutes: 60, size: "short", covers: [{ id: P("a-0"), minutes: 60 }] } })])
        expect((await load()).nodes.find((node) => node.id === P("a"))!.brief).toHaveLength(1)
        expect((await version(1)).nodes.every((node) => node.brief.length === 0)).toBe(true)
        const back = await restore(2, 1)
        expect(back.nodes.every((node) => node.brief.length === 0 && node.session === null)).toBe(true)
    })

    it("quarenta capítulos cheios cabem no plano, e o texto de cada um tem limite", async () => {
        const names = Array.from({ length: 40 }, (_, i) => `cheio-${i}`)
        // Metade no texto do bloco, metade na abordagem: a quantidade máxima de blocos com o texto máximo do capítulo.
        const half = Math.floor(PLAN_LIMITS.brief / PLAN_LIMITS.blocks / 2)
        expect((await edit(0, [add("demais", "chapter", null, { brief: brief("demais", PLAN_LIMITS.blocks, words(PLAN_LIMITS.block)).map((row, i) => ({ ...row, ways: Array.from({ length: PLAN_LIMITS.ways }, (_, n) => ({ id: P(`way-${i}-${n}`), text: words(PLAN_LIMITS.way), entryId: null })) })) })], 400)).code).toBe("PLAN_LIMIT")
        const text = words(half)
        const ways = (name: string, i: number) => [{ id: P(`${name}-w${i}`), text, entryId: null }]
        let rev = 0
        for (const name of names) await edit(rev++, [add(name, "chapter", null, { brief: brief(name, PLAN_LIMITS.blocks, text).map((row, i) => ({ ...row, ways: ways(name, i) })) })])
        expect((await load()).nodes).toHaveLength(40)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(async () => {
        fresh()
        await edit(0, chapters)
        await save(1, { kind: "manual", name: "Antes da virada" })
        await edit(1, [update("a", { title: "Mudou" })])
    })

    it("só a restauração conta, uma vez por pedido", async () => {
        expect(preparation("operations_total")).toEqual({})
        const operation = op()
        for (let i = 0; i < 2; i++) await read(api("versions/1/restore", "POST", {}, { rev: 2, operation }))
        expect((await load()).revision).toBe(3)
        expect(results("plan.restore")).toEqual({ ok: 1 })
        await restore(1, 1, 409)
        await restore(3, 99, 404)
        expect(preparation("operations_total")).toEqual({ "plan.restore/ok": 1, "plan.restore/conflict": 1, "plan.restore/refused": 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`virada|Mudou|${world.id}|${U.gm}`))
    })

    it("desligada, a versão volta igual e nada é contado", async () => {
        telemetry.configure({ enabled: false })
        expect(titles(await restore(2, 1))).toEqual(["a", "a1", "b"])
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })
})
