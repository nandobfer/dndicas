import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { ConclusionDto, ConclusionItemDto, RecollectionDto, StoryDto } from "@/features/campaigns/conclusion/types"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { conclusionItems, conclusions } from "@/features/campaigns/models/conclusion"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { Characters } from "@/features/campaigns/models/preparation"
import { sessions } from "@/features/campaigns/models/recordings"
import { structureStages } from "@/features/campaigns/models/structure"
import { holdArcWorker } from "@/features/campaigns/server/arcs/wake"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { recoverConclusions } from "@/features/campaigns/server/conclusion/recovery"
import { storyRoute } from "@/features/campaigns/server/conclusion/route"
import { holdConclusionWorker } from "@/features/campaigns/server/conclusion/wake"
import { sweepConclusion } from "@/features/campaigns/server/conclusion/worker"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { getCampaignDetail } from "@/features/campaigns/server/dto"
import { loadReading } from "@/features/campaigns/server/history/sources"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { DomainError } from "@/lib/api/route"
import { deployment } from "@/lib/integrations/deployment"
import { fresh, outcomes, preparation, published, results } from "../../telemetry/signals"
import { add, plan } from "../plan/build"
import { addCharacter, addEntry, caller, happen, journal, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { actor, audit, publish, state, U } from "../world/mocks"
import { ai, BRIDGE, calls, PACT, promptsOf, resetTale } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
const api = caller("story", storyRoute as unknown as Handler)
/** Bia joga com Lia; Caio, com Bruno. */
const ids = { lia: "", bruno: "", duke: "", bridge: "", pact: "" }

beforeEach(async () => {
    resetTale()
    for (const hold of [holdConclusionWorker, holdDivergenceWorker, holdArcWorker]) hold(true)
    await Promise.all([conclusions(), conclusionItems(), structureStages(), sessions(), plays()].map((rows) => rows.deleteMany({} as never)))
    await Promise.all([AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), JournalEntries.deleteMany({}), Characters.deleteMany({})])
    ids.lia = (await addCharacter("Lia"))._id
    ids.bruno = (await addCharacter("Bruno"))._id
    await Characters.updateOne({ _id: ids.lia }, { $set: { memberId: world.a } })
    await Characters.updateOne({ _id: ids.bruno }, { $set: { memberId: world.b } })
    ids.duke = (await addEntry({ kind: "npc", title: "Duque Varn", body: "Senhor da ponte." })).id
    const bridge = await addEntry({ kind: "event", title: "A queda da ponte", body: BRIDGE, visibility: party })
    const pact = await addEntry({ kind: "event", title: "O pacto", body: PACT })
    for (const entry of [bridge, pact]) await happen(entry.id, entry.revision)
    Object.assign(ids, { bridge: bridge.id, pact: pact.id })
    await addEntry({ kind: "event", title: "Preparado", body: "O livro diz que o duque vence." })
    vi.clearAllMocks()
    fresh()
})

type Reply = ConclusionDto & { code: string }
const story = (as = U.gm) => read(api("", "GET", undefined, { as })) as Promise<StoryDto>
const load = () => read(api("conclusion")) as Promise<ConclusionDto>
const choose = async (choice: string, status = 200, over: object = {}) => read(api("choice", "POST", { choice }, { rev: (await conclusions().findOne({ _id: world.id }))?.revision ?? 0, ...over }), status) as Promise<StoryDto & { code: string }>
const post = (path: string, data: unknown = {}, status = 200, over: object = {}) => read(api(path, "POST", data, over), status) as Promise<Reply>
const write = async (over: object = {}, status = 201, options: object = {}) => post("items", { section: "summary", subject: null, title: "O fim", body: "A ponte caiu.", ...over }, status, options)
const epilogue = (id: string, title: string, body = `${title}.`) => write({ section: "epilogue", subject: { kind: "character", id }, title, body })
const find = (dto: ConclusionDto, title: string) => dto.items.find((item) => item.title === title)!
const only = (...memberIds: string[]) => ({ mode: "members", memberIds })
const release = async (rows: [string, object][], status = 200, over: object = {}) => {
    const dto = await load()
    return post("publish", { items: rows.map(([title, audience]) => ({ id: find(dto, title).id, revision: find(dto, title).revision, audience })) }, status, over)
}
const memory = (as: string, query = "") => read(journal(`recollection${query}`, "GET", undefined, { as })) as Promise<RecollectionDto>
const titles = (dto: RecollectionDto) => dto.items.map((item) => item.entry.title)
const propose = (status = 202, over: object = {}) => post("propose", {}, status, over)
const sweep = async () => {
    await conclusions().updateMany({}, { $set: { next: 0 } })
    await sweepConclusion({ schedule: false })
    return load()
}
const suggest = async () => {
    await choose("conclude")
    await propose()
    return sweep()
}
const record = () => sessions().insertOne({ _id: randomUUID(), instance: deployment("livekit").instance, campaignId: world.id, open: true, startedAt: 1 } as never)
const OWN = /^campaign_conclusion/
/** Todo o banco, menos a decisão, a auditoria e o formato. */
async function snapshot(mask: RegExp = OWN) {
    const names = (await mongoose.connection.db!.listCollections().toArray()).map((row) => row.name).filter((name) => !mask.test(name) && !/audit/i.test(name)).sort()
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, JSON.stringify(await mongoose.connection.collection(name).find({}).sort({ _id: 1 }).toArray())])))
}

describe("acesso", () => {
    it("é só do mestre: jogador, ex-membro, `*` e simulação de outro usuário não abrem nada", async () => {
        await MemberModel.updateOne({ _id: world.b }, { $set: { status: "left" } })
        const id = randomUUID()
        const attempts: [string, string][] = [["", "GET"], ["conclusion", "GET"], [`items/${id}`, "PUT"], ...["choice", "propose", "stop", "publish", "items", `items/${id}/discard`, `items/${id}/restore`].map((path): [string, string] => [path, "POST"])]
        for (const [path, method] of attempts) {
            const data = method === "GET" ? undefined : {}
            await read(api(path, method, data, { as: U.A }), 403)
            await read(api(path, method, data, { as: U.B }), 404)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, data, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, data), 404)
            state.realUserId = undefined
        }
        expect(await conclusions().countDocuments()).toBe(0)
    })

    it("o texto de uma campanha não existe na outra, e a arquivada só se lê", async () => {
        await choose("conclude")
        const item = (await write()).items[0]!
        await read(api("choice", "POST", { choice: "conclude" }, { campaign: world.other, rev: 0 }))
        await read(api(`items/${item.id}`, "PUT", { title: "X", body: "Y" }, { campaign: world.other }), 404)
        await read(api("publish", "POST", { items: [{ id: item.id, revision: 1, audience: party }] }, { campaign: world.other }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect((await load()).story.canEdit).toBe(false)
        expect((await choose("continue", 409)).code).toBe("ARCHIVED")
        for (const path of ["propose", "publish", "items"]) expect((await post(path, {}, 409)).code).toBe("ARCHIVED")
    })

    it("o selo de concluída aparece só para o mestre", async () => {
        await choose("conclude")
        expect(await getCampaignDetail(world.id, U.gm)).toMatchObject({ concluded: true, status: "active" })
        expect(await getCampaignDetail(world.id, U.A)).not.toHaveProperty("concluded")
    })
})

describe("a decisão", () => {
    it("campanha antiga, sem registro, está em andamento e abre vazia", async () => {
        expect(await story()).toMatchObject({ status: "ongoing", choice: null, revision: 0, recording: false, canEdit: true })
        expect(await load()).toMatchObject({ items: [], run: { state: "idle", available: true, cost: { calls: 0 } } })
        expect((await write({}, 409)).code).toBe("STORY_ONGOING")
        expect((await post("propose", {}, 409)).code).toBe("STORY_ONGOING")
    })

    it("concluir, continuar e reabrir não mexem em mais nada, com a gravação aberta, e nenhuma chama a IA", async () => {
        await record()
        const before = await snapshot()
        expect(await choose("conclude")).toMatchObject({ status: "concluded", choice: "conclude", recording: true })
        expect(await choose("continue")).toMatchObject({ status: "ongoing", choice: "continue", recording: true })
        expect(await choose("conclude")).toMatchObject({ status: "concluded" })
        expect(await snapshot()).toEqual(before)
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("continuar guarda os textos e não os publica; concluir de novo os encontra", async () => {
        await choose("conclude")
        await write()
        await choose("continue")
        expect((await load()).items).toHaveLength(1)
        expect((await write({ section: "moment" }, 409)).code).toBe("STORY_ONGOING")
        expect((await memory(U.A)).items).toEqual([])
        await choose("conclude")
        expect(find(await load(), "O fim").status).toBe("draft")
    })

    it("virar campanha preserva tudo e só troca o formato", async () => {
        await CampaignModel.updateOne({ _id: world.id }, { $set: { format: "one_shot", defaults: { sessions: 2, minutes: 180, players: 4, level: 3 } } })
        await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
        await record()
        const before = await snapshot()
        const defaults = (await CampaignModel.findById(world.id).lean())!.defaults
        expect(await choose("campaign")).toMatchObject({ status: "ongoing", choice: "campaign", format: "campaign" })
        const after = await snapshot()
        const [was, now] = [before, after].map(({ campaigns: own, ...rest }) => ({ own, rest }))
        expect(now!.rest).toEqual(was!.rest)
        expect(now!.own).not.toEqual(was!.own)
        expect((await CampaignModel.findById(world.id).lean())!.defaults).toEqual(defaults)
        expect((await getCampaignDetail(world.id, U.A)).me.role).toBe("player")
        expect((await choose("campaign", 409)).code).toBe("NOT_ONE_SHOT")
        expect((await story()).choice).toBe("campaign")
    })

    it("duas janelas: a segunda é recusada; repetir o mesmo pedido, depois da resposta perdida, não decide de novo", async () => {
        const operation = op()
        await choose("conclude", 200, { rev: 0, operation })
        expect((await choose("continue", 409, { rev: 0 })).code).toBe("REVISION_CONFLICT")
        expect(await choose("conclude", 200, { rev: 0, operation })).toMatchObject({ status: "concluded", revision: 1 })
        const [one, two] = await Promise.all(["continue", "conclude"].map((choice) => api("choice", "POST", { choice }, { rev: 1 })))
        expect([one!.status, two!.status].sort()).toEqual([200, 409])
        expect((await story()).revision).toBe(2)
    })
})

describe("escrever", () => {
    beforeEach(async () => void (await choose("conclude")))

    it("um resumo e um epílogo por personagem; repetir o pedido não duplica", async () => {
        const operation = op()
        await write({}, 201, { operation })
        expect((await write({}, 201, { operation })).items).toHaveLength(1)
        expect((await write({ title: "Outro" }, 409)).code).toBe("CONCLUSION_TAKEN")
        await epilogue(ids.lia, "Lia volta ao mar")
        await epilogue(ids.bruno, "Bruno fica")
        expect((await write({ section: "epilogue", subject: { kind: "character", id: ids.lia } }, 409)).code).toBe("CONCLUSION_TAKEN")
        expect((await write({ section: "epilogue", subject: { kind: "character", id: "f".repeat(24) } }, 400)).code).toBe("INVALID_REFERENCE")
        await write({ section: "moment", title: "A queda" })
        await write({ section: "moment", title: "A fuga" })
        expect((await load()).items.map((item) => item.title)).toEqual(["O fim", "A queda", "A fuga", "Lia volta ao mar", "Bruno fica"])
    })

    it("corrigir em duas janelas recusa a segunda; o descartado volta, se o lugar ainda estiver livre", async () => {
        const item = find(await write(), "O fim")
        await read(api(`items/${item.id}`, "PUT", { title: "O fim", body: "Novo." }, { rev: 1 }))
        expect((await read(api(`items/${item.id}`, "PUT", { title: "O fim", body: "Velho." }, { rev: 1 }), 409)).code).toBe("REVISION_CONFLICT")
        await post(`items/${item.id}/discard`, {}, 200, { rev: 2 })
        await write({ title: "Outro fim" })
        expect((await post(`items/${item.id}/restore`, {}, 409, { rev: 3 })).code).toBe("CONCLUSION_TAKEN")
        const other = find(await load(), "Outro fim")
        await post(`items/${other.id}/discard`, {}, 200, { rev: 1 })
        expect(find(await post(`items/${item.id}/restore`, {}, 200, { rev: 3 }), "O fim")).toMatchObject({ status: "draft", body: "Novo." })
    })
})

describe("publicar", () => {
    beforeEach(async () => {
        await choose("conclude")
        await write()
        await epilogue(ids.lia, "Lia volta ao mar", "Lia compra um barco.")
        await epilogue(ids.bruno, "Bruno e o pacto", "Bruno guarda o segredo do duque.")
        vi.clearAllMocks()
    })

    it("só Bia e o mestre leem o epílogo dela, em todo lugar do Diário; Caio não recebe nada, nem o aviso", async () => {
        await release([["Lia volta ao mar", only(world.a)]])
        expect(titles(await memory(U.A))).toEqual(["Lia volta ao mar"])
        expect((await memory(U.A)).items[0]).toMatchObject({ section: "epilogue", mine: true, entry: { body: "Lia compra um barco." } })
        expect(titles(await memory(U.gm))).toEqual(["Lia volta ao mar"])
        expect((await memory(U.B)).items).toEqual([])
        for (const path of ["recollection", "entries", "chronology", "gallery", "summary", "search?q=barco", "mentions?q=Lia"]) {
            // `query` é o termo que ele mesmo digitou.
            const seen = JSON.stringify({ ...(await read(journal(path, "GET", undefined, { as: U.B }))), query: undefined })
            expect(seen, path).not.toMatch(/Lia volta|barco|"recollection":true/)
        }
        expect((await read(journal("summary", "GET", undefined, { as: U.A }))).recollection).toBe(true)
        expect((await read(journal("search?q=barco", "GET", undefined, { as: U.A }))).entries.items).toHaveLength(1)
        const id = find(await load(), "Lia volta ao mar").entry!.id
        await read(journal(`entries/${id}`, "GET", undefined, { as: U.B }), 404)
        // O aviso é por canal de pessoa: o de Caio não toca.
        expect(JSON.stringify(publish.mock.calls)).not.toContain(U.B)
        expect(publish.mock.calls.flatMap(([channels]) => channels as string[]).some((channel) => channel.includes(U.A))).toBe(true)
        expect(JSON.stringify([publish.mock.calls, audit.mock.calls, await AuditLog.find({}).lean()])).not.toMatch(/barco|Lia volta/)
    })

    it("“Ver como” mostra a leitura de cada um, e só o mestre pode pedir", async () => {
        await release([["O fim", party], ["Lia volta ao mar", only(world.a)], ["Bruno e o pacto", only(world.b)]])
        // O epílogo de quem lê abre a página.
        expect(titles(await memory(U.gm, `?as=${world.a}`))).toEqual(["Lia volta ao mar", "O fim"])
        expect(titles(await memory(U.gm, `?as=${world.b}`))).toEqual(["Bruno e o pacto", "O fim"])
        await read(journal(`recollection?as=${world.b}`, "GET", undefined, { as: U.A }), 403)
    })

    it("mudar quem vê, corrigir e excluir são da entrada do Diário, e valem na hora", async () => {
        await release([["Lia volta ao mar", only(world.a)]])
        const item = find(await load(), "Lia volta ao mar")
        const entry = await read(journal(`entries/${item.entry!.id}`)) as { revision: number }
        const edit = (over: object, rev: number) => read(journal(`entries/${item.entry!.id}`, "PATCH", { kind: "event", title: "Lia e o mar", body: "Lia compra dois barcos.", happened: true, ...over }, { rev })) as Promise<{ revision: number }>
        const saved = await edit({ visibility: only(world.b) }, entry.revision)
        expect((await memory(U.A)).items).toEqual([])
        expect(titles(await memory(U.B))).toEqual(["Lia e o mar"])
        expect(find(await load(), "Lia e o mar")).toMatchObject({ body: "Lia compra dois barcos.", entry: { visibility: { mode: "members", memberIds: [world.b] } } })
        expect((await read(api(`items/${item.id}`, "PUT", { title: "X", body: "Y" }, { rev: item.revision }), 409)).code).toBe("CONCLUSION_PUBLISHED")
        await read(journal(`entries/${item.entry!.id}`, "DELETE", undefined, { rev: saved.revision }))
        expect((await memory(U.B)).items).toEqual([])
        // O texto volta a ser do mestre, e dá para publicar de novo.
        expect(find(await load(), "Lia volta ao mar")).toMatchObject({ status: "withdrawn", entry: null })
        await release([["Lia volta ao mar", only(world.a)]])
        expect(titles(await memory(U.A))).toEqual(["Lia volta ao mar"])
    })

    it("a entrada que mudou de tipo no Diário continua na Recordação, e o mestre recebe o tipo de agora", async () => {
        await release([["O fim", party]])
        const { entry } = find(await load(), "O fim")
        expect(entry).toMatchObject({ kind: "chapter" })
        const { revision } = (await read(journal(`entries/${entry!.id}`))) as { revision: number }
        await read(journal(`entries/${entry!.id}`, "PATCH", { kind: "event", title: "O fim", body: "A ponte caiu.", happened: true, visibility: party }, { rev: revision }))
        expect(find(await load(), "O fim").entry).toMatchObject({ id: entry!.id, kind: "event" })
        expect(titles(await memory(U.A))).toEqual(["O fim"])
    })

    it("quem sai da campanha perde a Recordação; o mestre continua lendo", async () => {
        await release([["Lia volta ao mar", only(world.a)], ["O fim", party]])
        await MemberModel.updateOne({ _id: world.a }, { $set: { status: "left" } })
        await read(journal("recollection", "GET", undefined, { as: U.A }), 404)
        await read(journal(`recollection?as=${world.a}`), 404)
        expect(titles(await memory(U.gm))).toHaveLength(2)
        expect(find(await load(), "Lia volta ao mar").subject).toMatchObject({ name: "Lia", memberId: null })
    })

    it("é tudo ou nada: um texto mudado em outra janela ou um destinatário que saiu não publica nenhum", async () => {
        const dto = await load()
        const rows = dto.items.map(({ id, revision }) => ({ id, revision, audience: party }))
        expect((await post("publish", { items: rows.map((row, i) => (i === 2 ? { ...row, revision: 9 } : row)) }, 409)).code).toBe("REVISION_CONFLICT")
        await MemberModel.updateOne({ _id: world.b }, { $set: { status: "left" } })
        await release([["O fim", party], ["Bruno e o pacto", only(world.b)]], 400)
        expect((await memory(U.gm)).items).toEqual([])
        expect(await JournalEntries.countDocuments({ campaignId: world.id, kind: "chapter" })).toBe(0)
    })

    it("repetir o pedido, depois da resposta perdida, não cria outra entrada", async () => {
        const dto = await load()
        const items = [{ id: find(dto, "O fim").id, revision: 1, audience: party }]
        const operation = op()
        await post("publish", { items }, 200, { operation })
        await post("publish", { items }, 200, { operation })
        expect(await JournalEntries.countDocuments({ campaignId: world.id, "draft.title": "O fim" })).toBe(1)
        expect((await post("publish", { items: [{ ...items[0]!, revision: 2 }] }, 409)).code).toBe("CONCLUSION_PUBLISHED")
    })

    it("o publicado é acontecimento, mas não vira fonte do que o grupo viveu", async () => {
        await release([["O fim", party]])
        const doc = (await JournalEntries.findOne({ "draft.title": "O fim" }).lean())!
        expect(doc).toMatchObject({ kind: "chapter", happened: true })
        const { blocks } = await loadReading(world.id, U.gm, { materials: [], journal: true, plays: [], analyses: [], notes: [] }, [])
        const text = blocks.flatMap((block) => block.passages.map((passage) => passage.label))
        expect(text).toEqual(expect.arrayContaining(["Diário: A queda da ponte", "Diário: O pacto"]))
        expect(text).not.toContain("Diário: O fim")
    })
})

describe("sugestões da IA", () => {
    it("lê só o vivido, sem gravação, cita a origem e nasce Só mestre", async () => {
        const dto = await suggest()
        expect(calls()).toEqual(["read", "write"])
        expect(promptsOf("read").join()).not.toContain("o duque vence")
        expect(dto.run).toMatchObject({ state: "ready", left: 0, failure: null })
        // Sem citação conferida, o fato não existe; sem fato, só o epílogo pode sair.
        expect(dto.items.map((item) => [item.title, item.status, item.origin])).toEqual(["O fim da ponte", "Ravena isolada", "O duque some", "Lia volta ao mar", "Bruno e o pacto"].map((title) => [title, "draft", "ai"]))
        expect(find(dto, "O fim da ponte").sources).toEqual([{ kind: "entry", id: ids.bridge, label: "Diário: A queda da ponte", quote: BRIDGE, readers: { mode: "party", memberIds: [] } }])
        expect(find(dto, "Bruno e o pacto").sources[0]).toMatchObject({ id: ids.pact, readers: { mode: "master" } })
        expect(find(dto, "O duque some").subject).toMatchObject({ kind: "npc", id: ids.duke, name: "Duque Varn" })
        expect((await memory(U.A)).items).toEqual([])
        const [call] = ai.generate.mock.calls[0]!
        expect(call).toMatchObject({ endUser: expect.any(String), consumption: { origin: "campaign-conclusion", subject: world.id } })
    })

    it("a IA falha, o mestre conclui e publica à mão, e tentar de novo não paga a leitura outra vez", async () => {
        await choose("conclude")
        await propose()
        ai.before = (stage) => {
            if (stage === "write") throw new Error("segredo do provedor")
        }
        await sweep()
        const failed = await sweep()
        expect(failed.run).toMatchObject({ state: "failed", failure: "provider" })
        expect(JSON.stringify(failed)).not.toContain("segredo do provedor")
        await write({ title: "Do mestre" })
        await release([["Do mestre", party]])
        expect(titles(await memory(U.B))).toEqual(["Do mestre"])
        ai.before = null
        await propose()
        const done = await sweep()
        expect(calls().filter((stage) => stage === "read")).toHaveLength(1)
        expect(done.run).toMatchObject({ state: "ready", round: 1 })
        // O resumo do mestre guarda o lugar.
        expect(done.items.filter((item: ConclusionItemDto) => item.section === "summary").map((item) => item.title)).toEqual(["Do mestre"])
        expect(done.items.some((item) => item.section === "epilogue")).toBe(true)
    })

    it("pedir de novo troca só as intocadas e reaproveita a leitura", async () => {
        const first = await suggest()
        const kept = find(first, "Lia volta ao mar")
        await read(api(`items/${kept.id}`, "PUT", { title: "Lia no mar", body: "Outro." }, { rev: 1 }))
        await post(`items/${find(first, "Ravena isolada").id}/discard`)
        await propose()
        const again = await sweep()
        expect(calls()).toEqual(["read", "write", "write"])
        expect(again.run.round).toBe(2)
        expect(find(again, "Lia no mar")).toMatchObject({ id: kept.id, edited: true })
        expect(again.items.filter((item) => item.subject?.id === ids.lia)).toHaveLength(1)
        expect(again.items.filter((item) => item.title === "Ravena isolada").map((item) => item.status)).toEqual(["discarded"])
        expect(find(again, "O fim da ponte").id).not.toBe(find(first, "O fim da ponte").id)
    })

    it("continuar a história no meio interrompe sem gravar, e guarda o que já havia", async () => {
        await choose("conclude")
        await write({ section: "moment", title: "A fuga" })
        await propose()
        ai.before = async (stage) => {
            if (stage === "write") await choose("continue")
        }
        const dto = await sweep()
        expect(dto.story.status).toBe("ongoing")
        expect(dto.run.state).toBe("idle")
        expect(dto.items.map((item) => item.title)).toEqual(["A fuga"])
    })

    it("parar no meio não grava nada, e a queda do servidor é retomada sem pagar de novo", async () => {
        await choose("conclude")
        await propose()
        ai.before = async (stage) => {
            if (stage === "write") await post("stop")
        }
        expect((await sweep()).items).toEqual([])
        ai.before = null
        await propose()
        // O processo morreu com a posse.
        await conclusions().updateOne({ _id: world.id }, { $set: { claim: "morto", until: Date.now() - 1, next: 0 } })
        expect(await recoverConclusions()).toBe(1)
        await vi.waitFor(async () => expect((await load()).run.state).toBe("ready"))
        expect(calls().filter((stage) => stage === "read")).toHaveLength(1)
    })

    it("clicar duas vezes abre uma rodada só, e sem nada vivido explica o que falta", async () => {
        await choose("conclude")
        await Promise.all([propose(), propose()])
        expect((await conclusions().findOne({ _id: world.id }))!.round).toBe(1)
        await JournalEntries.updateMany({}, { $set: { happened: false } })
        const dto = await sweep()
        expect(dto.run).toMatchObject({ state: "failed", failure: "empty" })
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it.each(["read", "write"])("arquivar durante a etapa %s não grava sugestão", async (during) => {
        await choose("conclude")
        await propose()
        ai.before = async (stage) => {
            if (stage === during) await archiveCampaign(world.id, U.gm)
        }
        await sweep()
        expect(await conclusionItems().countDocuments()).toBe(0)
        expect(calls().filter((stage) => stage === "write")).toHaveLength(during === "write" ? 1 : 0)
        expect(await conclusions().findOne({ _id: world.id })).toMatchObject({ state: "idle" })
        expect(results("story.propose")).toEqual({ cancelled: 1 })
    })

    it("arquivar com a gravação das sugestões já aberta também a descarta", async () => {
        await choose("conclude")
        await propose()
        const transaction = mongoose.connection.transaction.bind(mongoose.connection)
        let armed = false
        ai.before = (stage) => void (armed = stage === "write")
        const spy = vi.spyOn(mongoose.connection, "transaction").mockImplementation(((run: (session: mongoose.ClientSession) => Promise<unknown>) =>
            transaction(async (session) => {
                if (armed) {
                    armed = false
                    // A transação do worker já enxerga a campanha ativa quando o arquivamento é confirmado.
                    expect(await CampaignModel.findById(world.id).session(session).lean()).toMatchObject({ status: "active" })
                    await archiveCampaign(world.id, U.gm)
                }
                return run(session)
            })) as never)
        await sweep()
        spy.mockRestore()
        expect(calls()).toContain("write")
        expect(await CampaignModel.findById(world.id).lean()).toMatchObject({ status: "archived" })
        expect(await conclusionItems().countDocuments()).toBe(0)
        expect(await conclusions().findOne({ _id: world.id })).toMatchObject({ state: "idle" })
    })

    it("uma rodada pedida com o arquivamento já aberto também não grava nada", async () => {
        await choose("conclude")
        const transaction = mongoose.connection.transaction.bind(mongoose.connection)
        type Run = (session: mongoose.ClientSession) => Promise<unknown>
        const [opened, enqueued, archived] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
        let turn: "archive" | "worker" | null = "archive"
        const spy = vi.spyOn(mongoose.connection, "transaction").mockImplementation(((run: Run) => {
            const mine = turn
            turn = null
            let first = true
            return transaction(async (session) => {
                if (!mine || !first) return run(session)
                first = false
                // As duas leem a campanha ativa e a decisão antes de a outra confirmar qualquer coisa.
                expect(await CampaignModel.findById(world.id).session(session).lean()).toMatchObject({ status: "active" })
                const { state } = (await conclusions().findOne({ _id: world.id }, { session }))!
                if (mine === "archive") {
                    expect(state).toBe("idle")
                    opened.resolve()
                    await enqueued.promise
                } else {
                    expect(state).toBe("running")
                    enqueued.resolve()
                    await archived.promise
                }
                return run(session)
            })
        }) as never)
        const archiving = archiveCampaign(world.id, U.gm).finally(archived.resolve)
        await opened.promise
        await propose()
        ai.before = (stage) => void (stage === "write" && (turn = "worker"))
        await sweep()
        await archiving
        spy.mockRestore()
        expect(calls()).toContain("write")
        expect(await CampaignModel.findById(world.id).lean()).toMatchObject({ status: "archived" })
        expect(await conclusionItems().countDocuments()).toBe(0)
        expect((await conclusions().findOne({ _id: world.id }))!.state).not.toBe("running")
    })
})

describe("telemetria", () => {
    const choices = (choice: string) => published("dndicas_campaign_story_choices_total", { choice })
    const seconds = () => published("dndicas_campaign_story_review_seconds_count")
    const total = (operation: string) => outcomes(operation)
    const plus = (before: Record<string, number>, more: Record<string, number>) => Object.fromEntries(Object.entries({ ...before, ...Object.fromEntries(Object.entries(more).map(([key, value]) => [key, (before[key] ?? 0) + value])) }))

    it("cada decisão conta uma vez; repetição não conta, e recusa de acesso conta como recusa", async () => {
        const [close, conclude, go] = [total("story.close"), choices("conclude"), choices("continue")]
        const operation = op()
        await choose("conclude", 200, { rev: 0, operation })
        await choose("conclude", 200, { rev: 0, operation })
        await choose("continue")
        await read(api("choice", "POST", { choice: "conclude" }, { as: U.A }), 403)
        expect([choices("conclude") - conclude, choices("continue") - go]).toEqual([1, 1])
        const after = total("story.close")
        expect(after.ok! - (close.ok ?? 0)).toBe(2)
        expect(Object.values(after).reduce((a, b) => a + b, 0) - Object.values(close).reduce((a, b) => a + b, 0)).toBe(3)
    })

    it("quem perdeu a permissão de jogar, ou simula outra pessoa, também conta como recusa", async () => {
        await choose("conclude")
        const [close, publish] = [total("story.close"), total("story.publish")]
        const attempt = async (status: number) => {
            await read(api("choice", "POST", { choice: "continue" }), status)
            await read(api("publish", "POST", { items: [] }), status)
        }
        const guard = vi.spyOn(actor, "requirePermissionActor").mockRejectedValue(new DomainError(403, "Você não tem permissão.", "FORBIDDEN"))
        await attempt(403)
        guard.mockRestore()
        state.realUserId = U.admin
        await attempt(404)
        state.realUserId = undefined
        expect(total("story.close")).toEqual(plus(close, { denied: 2 }))
        expect(total("story.publish")).toEqual(plus(publish, { denied: 2 }))
        expect((await story()).status).toBe("concluded")
    })

    it("publicar antes um texto escrito à mão não gasta a medida da revisão das sugestões", async () => {
        await suggest()
        const reviews = seconds()
        await write({ section: "moment", title: "O brinde", body: "Todos brindaram." })
        await release([["O brinde", party]])
        expect(seconds() - reviews).toBe(0)
        await release([["O fim da ponte", party]])
        expect(seconds() - reviews).toBe(1)
        await release([["Ravena isolada", party]])
        expect(seconds() - reviews).toBe(1)
    })

    it("publicar conta uma vez, com a parcela aproveitada e o tempo de revisão em segundos", async () => {
        const [before, reviews] = [total("story.publish"), seconds()]
        const dto = await suggest()
        await conclusions().updateOne({ _id: world.id }, { $set: { reviewing: Date.now() - 90_000 } })
        await read(api(`items/${find(dto, "Ravena isolada").id}`, "PUT", { title: "Ravena isolada", body: "Mudei." }, { rev: 1 }))
        await post(`items/${find(dto, "O duque some").id}/discard`)
        const operation = op()
        const items = ["O fim da ponte", "Ravena isolada"].map((title) => ({ id: find(dto, title).id, revision: title === "Ravena isolada" ? 2 : 1, audience: party }))
        await post("publish", { items }, 200, { operation })
        await post("publish", { items }, 200, { operation })
        expect(total("story.publish")).toEqual(plus(before, { ok: 1 }))
        expect(seconds() - reviews).toBe(1)
        const spent = published("dndicas_campaign_story_review_seconds_sum")
        expect(spent).toBeGreaterThanOrEqual(90)
        expect(spent).toBeLessThan(10_000)
        expect(preparation("suggestions_total", "conclusion")).toEqual({ accepted: 1, adjusted: 1, discarded: 1 })
        expect(preparation("items_total", "conclusion")).toEqual({ created: 5 })
        expect(results("story.propose")).toEqual({ ok: 1 })
    })

    it("coleta fora do ar não muda o jogo", async () => {
        const broken = vi.spyOn(telemetry, "render").mockImplementation(() => {
            throw new Error("fora")
        })
        telemetry.configure({ enabled: false, sampleRate: 0 })
        const dto = await suggest()
        await release([["O fim da ponte", party]])
        expect(dto.run.state).toBe("ready")
        expect(titles(await memory(U.A))).toEqual(["O fim da ponte"])
        broken.mockRestore()
    })
})
