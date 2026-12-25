import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Assets } from "@/features/campaigns/models/media"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Npcs } from "@/features/campaigns/models/preparation"
import { sessions } from "@/features/campaigns/models/recordings"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { deployment } from "@/lib/integrations/deployment"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { JOURNAL_LIMITS } from "@/features/campaigns/journal/constants"
import { journalRoute } from "@/features/campaigns/server/journal/route"
import { removeMember } from "@/features/campaigns/server/members"
import { seedPlayers } from "../accounts"
import { collect, outcomes } from "../../telemetry/signals"

const U = vi.hoisted(() => ({ gm: "a00000000000000000000001", A: "a00000000000000000000002", B: "a00000000000000000000003", admin: "a00000000000000000000009" }))
const m = vi.hoisted(() => ({
    user: U.gm,
    permissions: ["campaigns.play", "campaigns.journal.agent"] as string[],
    realUserId: undefined as string | undefined,
    publish: vi.fn(),
    audit: vi.fn(),
    read: vi.fn(),
    copy: vi.fn(async (_from: string, _to: string) => undefined),
    remove: vi.fn(async (_key: string) => undefined),
}))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        expect(key).toBe("campaigns.play")
        return { id: m.user, name: m.user, role: "user", permissions: m.permissions, realUserId: m.realUserId }
    },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.read, uploadFile: vi.fn(), deleteFile: m.remove, copyFile: m.copy }))

let db: MongoMemoryReplSet
let id: string, other: string, a: string, b: string

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await ensureCampaignIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
})

beforeEach(async () => {
    vi.clearAllMocks()
    m.user = U.gm
    m.permissions = ["campaigns.play", "campaigns.journal.agent"]
    m.realUserId = undefined
    m.read.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array([1, 2, 3])).body }))
    await seedPlayers([U.gm, U.A, U.B])
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: U.gm }))._id)
    other = String((await CampaignModel.create({ name: "Outra", ownerId: U.gm }))._id)
    const members = await MemberModel.create(
        [U.gm, U.A, U.B].map((userId) => ({ userId, campaignId: id, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })),
    )
    await MemberModel.create({ userId: U.gm, campaignId: other, role: "owner", primaryColor: "#eeeeee" })
    a = String(members[1]._id)
    b = String(members[2]._id)
})

interface Options {
    as?: string
    rev?: number
    operation?: string
    campaign?: string
}

async function call(path: string, method = "GET", body?: unknown, options: Options = {}) {
    m.user = options.as ?? U.gm
    const campaign = options.campaign ?? id
    const req = new NextRequest(`http://localhost/api/campaigns/${campaign}/journal/${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { "Content-Type": "application/json", "If-Match": String(options.rev ?? 1), "X-Operation": options.operation ?? crypto.randomUUID() },
    })
    const params = { id: campaign, path: path.split("?")[0].split("/").filter(Boolean) }
    return journalRoute(req, { params: Promise.resolve(params) })
}

async function data(response: Promise<Response>, status = 200) {
    const res = await response
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBe(status)
    return json.data
}

const entry = (over: Record<string, unknown> = {}) => ({ kind: "npc", title: "Dragão Vermelho", body: "Guardião da montanha.", visibility: { mode: "party", memberIds: [] }, ...over })

async function create(over: Record<string, unknown> = {}, options: Options = {}) {
    return data(call("entries", "POST", entry(over), options), 201) as Promise<{ id: string; revision: number }>
}

const master = { mode: "master", memberIds: [] }
const party = { mode: "party", memberIds: [] }
const save = (entryId: string, revision: number, over: Record<string, unknown> = {}, status = 200) => data(call(`entries/${entryId}`, "PATCH", entry(over), { rev: revision }), status)
const player = (entryId: string, as = U.A) => data(call(`entries/${entryId}`, "GET", undefined, { as }))
/** Os jogadores ainda leem o texto anterior: é como a migração e a estruturação por IA deixam a entrada. */
const leaveBehind = (entryId: string, set: Record<string, unknown>) => JournalEntries.updateOne({ _id: entryId }, { $set: { ...set, dirty: true } })

const titles = (page: { items: { title: string }[] }) => page.items.map((item) => item.title)

describe("visibilidade das entradas", () => {
    it("“Só mestre” não chega ao jogador: lista, detalhe, busca, contagens e cronologia não a revelam", async () => {
        const draft = await create({ visibility: master, timeline: { order: 1, label: "Dia 1" } })
        expect(titles(await data(call("entries")))).toEqual(["Dragão Vermelho"])
        expect(titles(await data(call("entries", "GET", undefined, { as: U.A })))).toEqual([])
        expect((await call(`entries/${draft.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await call(`entries/${draft.id}/draft`, "GET", undefined, { as: U.A })).status).toBe(404)
        const search = await data(call("search?q=dragao", "GET", undefined, { as: U.A }))
        expect(search.entries.items).toEqual([])
        const summary = await data(call("summary", "GET", undefined, { as: U.A }))
        expect(summary.counts.npc).toBe(0)
        expect(summary.members).toBeUndefined()
        expect(await data(call("chronology", "GET", undefined, { as: U.A }))).toEqual({ sessions: [], others: null, next: null })
    })

    it("salvar já vale para o grupo, para os destinatários escolhidos ou só para o mestre", async () => {
        await create({ title: "Taverna" })
        const secret = await create({ title: "Pista de Ana", visibility: { mode: "members", memberIds: [a] } })
        const plan = await create({ title: "Plano do vilão", visibility: master })
        expect((await JournalEntries.findById(plan.id).lean())!.publication).toBeNull()

        expect(titles(await data(call("entries", "GET", undefined, { as: U.A }))).sort()).toEqual(["Pista de Ana", "Taverna"])
        expect(titles(await data(call("entries", "GET", undefined, { as: U.B })))).toEqual(["Taverna"])
        expect((await call(`entries/${secret.id}`, "GET", undefined, { as: U.B })).status).toBe(404)
        expect((await call(`entries/${plan.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await data(call("summary", "GET", undefined, { as: U.B }))).counts.npc).toBe(1)
        expect((await data(call("search?q=pista", "GET", undefined, { as: U.B }))).entries.items).toEqual([])
        expect((await data(call("search?q=pista", "GET", undefined, { as: U.A }))).entries.items).toHaveLength(1)
    })

    it("busca sem acento e sem diferença de maiúsculas", async () => {
        const created = await create({ title: "Ponte de Pedra", body: "O dragão dorme sob a PONTE." })
        const hits = await data(call("search?q=DRAGAO", "GET", undefined, { as: U.A }))
        expect(hits.entries.items.map((item: { title: string }) => item.title)).toEqual(["Ponte de Pedra"])
        expect(hits.entries.items[0].excerpt).toContain("dragão")
        expect((await call("search?q=a", "GET", undefined, { as: U.A })).status).toBe(400)
    })

    it("salvar já troca o que o jogador lê, e o texto anterior fica guardado para o mestre", async () => {
        const created = await create({ title: "Mapa antigo" })
        await save(created.id, created.revision, { title: "Mapa novo", body: "Texto revelado" })
        expect((await player(created.id)).title).toBe("Mapa novo")
        expect((await data(call("search?q=revelado", "GET", undefined, { as: U.A }))).entries.items).toHaveLength(1)
        const versions = await data(call(`entries/${created.id}/versions`))
        expect(versions).toEqual([{ version: 1, savedAt: expect.any(String), correction: "", title: "Mapa antigo" }])
        expect((await call(`entries/${created.id}/versions`, "GET", undefined, { as: U.A })).status).toBe(404)
    })

    it("não há mais rota de publicar nem de despublicar", async () => {
        const created = await create()
        for (const action of ["publish", "unpublish"]) expect((await call(`entries/${created.id}/${action}`, "POST", {}, { rev: created.revision })).status).toBe(404)
    })

    it("entrada pendente: o jogador segue no texto anterior até o mestre salvar, mesmo sem mudar nada", async () => {
        const created = await create({ title: "Mapa antigo" })
        await leaveBehind(created.id, { "draft.title": "Mapa novo", "draft.body": "Segredo revelado" })
        expect((await player(created.id)).title).toBe("Mapa antigo")
        expect((await data(call("search?q=segredo", "GET", undefined, { as: U.A }))).entries.items).toEqual([])
        expect((await data(call(`entries/${created.id}`))).master.pending).toBe(true)
        await save(created.id, created.revision, { title: "Mapa novo", body: "Segredo revelado" })
        expect((await player(created.id)).title).toBe("Mapa novo")
        expect((await data(call(`entries/${created.id}`))).master.pending).toBe(false)
    })

    it("links internos e relações para algo invisível viram texto puro ou somem", async () => {
        const hidden = await create({ title: "Covil secreto", kind: "location", visibility: master })
        const shown = await create({ title: "Vila", kind: "location" })
        const main = await create({
            title: "Rumores",
            kind: "event",
            body: `Fale do [covil](#diario:location:${hidden.id}) e da [vila](#diario:location:${shown.id}).`,
            relations: [
                { entryId: hidden.id, label: "esconde" },
                { entryId: shown.id, label: "perto de" },
            ],
        })
        const dto = await data(call(`entries/${main.id}`, "GET", undefined, { as: U.A }))
        expect(dto.body).toContain(`Fale do covil e da [vila](#diario:location:${shown.id})`)
        expect(dto.body).not.toContain(hidden.id)
        expect(dto.relations.map((relation: { title: string }) => relation.title)).toEqual(["Vila"])
        expect(JSON.stringify(dto)).not.toContain("Covil secreto")
        const own = await data(call(`entries/${main.id}`))
        expect(own.relations).toHaveLength(2)
    })

    it("trechos da busca, da cronologia e das notas não levam o destino dos links internos", async () => {
        const hidden = await create({ title: "Covil secreto", kind: "location", visibility: master })
        const main = await create({ title: "Rumores", kind: "event", happened: true, body: `Fale do [covil](#diario:location:${hidden.id}) hoje.`, timeline: { order: 1, label: "Dia 1" } })
        await data(call("notes", "POST", { title: "Minha", body: `Rever o [covil](#diario:location:${hidden.id})`, entryId: null, sharedWithMaster: false }, { as: U.A }), 201)
        const found = await data(call("search?q=covil", "GET", undefined, { as: U.A }))
        expect(found.entries.items[0].excerpt).toBe("Fale do covil hoje.")
        expect(found.notes.items[0].excerpt).toBe("Rever o covil")
        const line = await data(call("chronology", "GET", undefined, { as: U.A }))
        expect(line.others.events[0].excerpt).toBe("Fale do covil hoje.")
        expect(JSON.stringify([found, line])).not.toMatch(new RegExp(`${hidden.id}|#diario`))
        // O índice também não guarda o destino: o id e o tipo do alvo não são pesquisáveis.
        for (const q of [hidden.id, "diario:location"]) expect((await data(call(`search?q=${q}`, "GET", undefined, { as: U.A }))).entries.items).toEqual([])
    })

    it("numa entrada pendente, tipo, busca e contagens do jogador seguem o que ele lê", async () => {
        const created = await create({ title: "Estranho", kind: "npc" })
        const before = await player(created.id)
        expect(before).not.toHaveProperty("revision")
        await leaveBehind(created.id, { kind: "quest", "draft.status": "active" })
        expect(await player(created.id)).toEqual(before)
        expect(titles(await data(call("entries?kind=npc", "GET", undefined, { as: U.A })))).toEqual(["Estranho"])
        expect(titles(await data(call("entries?kind=quest", "GET", undefined, { as: U.A })))).toEqual([])
        expect((await data(call("search?q=estranho", "GET", undefined, { as: U.A }))).entries.items[0].kind).toBe("npc")
        expect(await data(call("summary", "GET", undefined, { as: U.A }))).toMatchObject({ counts: { npc: 1, quest: 0 }, activeQuests: [] })
        expect((await data(call("summary"))).counts).toMatchObject({ npc: 0, quest: 1 })
        await save(created.id, created.revision, { title: "Estranho", kind: "quest", status: "active" })
        expect((await player(created.id)).kind).toBe("quest")
    })

    it("mudar quem vê vale na hora e avisa só os afetados", async () => {
        const created = await create({ title: "Carta", visibility: { mode: "members", memberIds: [a] } })
        m.publish.mockClear()
        await data(call(`entries/${created.id}`, "PATCH", entry({ title: "Carta", visibility: { mode: "members", memberIds: [b] } }), { rev: created.revision }))
        expect((await call(`entries/${created.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.B }))).title).toBe("Carta")
        // Quem perdeu o acesso descarta o que tinha na tela; o aviso não diz o quê.
        expect(m.publish.mock.calls).toEqual([
            [[U.gm, U.B].map(campaignsUserChannel), CAMPAIGN_EVENTS.journal, { campaignId: id }],
            [[campaignsUserChannel(U.A)], CAMPAIGN_EVENTS.journal, { campaignId: id, revoked: true }],
        ])
    })

    it("o que os jogadores não leem avisa só o mestre, e a auditoria não leva título nem corpo", async () => {
        const created = await create({ title: "Carta", body: "Aberta." })
        const readAt = (await player(created.id)).publishedAt
        m.publish.mockClear()
        await save(created.id, created.revision, { title: "Carta", body: "Aberta.\n\n> [!segredo] Nota\n> É falsa." })
        expect(m.publish).toHaveBeenCalledExactlyOnceWith([campaignsUserChannel(U.gm)], CAMPAIGN_EVENTS.journal, { campaignId: id })
        expect((await player(created.id)).publishedAt).toBe(readAt)

        m.publish.mockClear()
        await create({ title: "Nome sigiloso", body: "Corpo sigiloso", visibility: master })
        expect(m.publish).toHaveBeenCalledExactlyOnceWith([campaignsUserChannel(U.gm)], CAMPAIGN_EVENTS.journal, { campaignId: id })
        expect(JSON.stringify(m.audit.mock.calls)).not.toMatch(/sigiloso/)
    })

    it("fontes gravadas só aparecem para quem pode abrir a sessão", async () => {
        const instance = deployment("livekit").instance
        await sessions().insertMany([
            { _id: "rec-shared", instance, campaignId: id, open: false, visibility: "campaign", startedAt: 1 },
            { _id: "rec-private", instance, campaignId: id, open: false, visibility: "owner", startedAt: 2 },
        ] as never)
        const created = await create({
            kind: "event",
            title: "Emboscada",
            sources: [
                { kind: "recording", recordingId: "rec-shared", at: 5000, lineId: null },
                { kind: "recording", recordingId: "rec-private", at: null, lineId: null },
            ],
        })
        expect((await player(created.id)).sources.map((source: { recordingId: string; link: string }) => [source.recordingId, source.link])).toEqual([["rec-shared", `/campanhas/${id}/sessoes/rec-shared?at=5000`]])
        expect((await data(call(`entries/${created.id}`))).sources).toHaveLength(2)
    })
})

describe("escritas do mestre", () => {
    it("jogador não escreve e simulação de outro usuário não lê", async () => {
        expect((await call("entries", "POST", entry(), { as: U.A })).status).toBe(403)
        m.realUserId = U.admin
        expect((await call("entries", "GET", undefined, { as: U.A })).status).toBe(404)
    })

    it("revisão antiga = 409 e a mesma operação não duplica", async () => {
        const operation = crypto.randomUUID()
        const first = await create({}, { operation })
        const again = await create({}, { operation })
        expect(again.id).toBe(first.id)
        expect(await JournalEntries.countDocuments({ campaignId: id })).toBe(1)
        await data(call(`entries/${first.id}`, "PATCH", entry({ title: "Novo" }), { rev: first.revision }))
        const stale = await call(`entries/${first.id}`, "PATCH", entry({ title: "Atrasado" }), { rev: first.revision })
        expect(stale.status).toBe(409)
        expect((await data(call(`entries/${first.id}/draft`))).title).toBe("Novo")
    })

    it("isola as campanhas: relação com entrada de outra campanha é recusada e o id não abre por outra rota", async () => {
        const foreign = await create({ title: "De outra mesa" }, { campaign: other })
        expect((await call("entries", "POST", entry({ relations: [{ entryId: foreign.id, label: "" }] }))).status).toBe(400)
        expect((await call(`entries/${foreign.id}`)).status).toBe(404)
    })

    it("campanha arquivada fica só leitura", async () => {
        const created = await create()
        await CampaignModel.updateOne({ _id: id }, { $set: { status: "archived" } })
        expect((await call(`entries/${created.id}`, "PATCH", entry({ title: "Depois" }), { rev: created.revision })).status).toBe(409)
        expect((await data(call("summary"))).canEdit).toBe(false)
    })

    it("restaurar uma versão vale na hora para quem vê, com o tipo dela, e guarda o texto que saiu", async () => {
        const created = await create({ title: "Primeira" })
        const edited = await save(created.id, created.revision, { title: "Segunda", kind: "quest", status: "active" })
        const restored = await data(call(`entries/${created.id}/versions/1/restore`, "POST", {}, { rev: edited.revision }))
        expect(restored).toMatchObject({ title: "Primeira", kind: "npc" })
        expect(await player(created.id)).toMatchObject({ title: "Primeira", kind: "npc" })
        const versions = await data(call(`entries/${created.id}/versions`))
        expect(versions.map((row: { version: number; title: string }) => [row.version, row.title])).toEqual([[2, "Segunda"], [1, "Primeira"]])
    })

    it("guarda só as últimas versões e não repete uma igual", async () => {
        let { id: entryId, revision } = await create({ title: "Texto 0" })
        for (let i = 1; i <= JOURNAL_LIMITS.versions + 2; i++) revision = (await save(entryId, revision, { title: `Texto ${i}` })).revision
        revision = (await save(entryId, revision, { title: `Texto ${JOURNAL_LIMITS.versions + 2}`, visibility: master })).revision
        const versions = (await data(call(`entries/${entryId}/versions`))) as { version: number }[]
        expect(versions).toHaveLength(JOURNAL_LIMITS.versions)
        expect([versions[0]!.version, versions.at(-1)!.version]).toEqual([JOURNAL_LIMITS.versions + 2, 3])
    })

    it("voltar para “Só mestre” tira dos jogadores na hora, e mostrar de novo leva o texto de agora", async () => {
        const created = await create({ title: "Primeira" })
        const off = await save(created.id, created.revision, { title: "Primeira", visibility: master })
        expect((await call(`entries/${created.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await JournalEntries.findById(created.id).lean())!.publication).toBeNull()
        const edited = await save(created.id, off.revision, { title: "Corrigida", visibility: master })
        await save(created.id, edited.revision, { title: "Corrigida", visibility: party })
        expect((await player(created.id)).title).toBe("Corrigida")
    })

    it("“Já aconteceu” muda sem mexer no texto, exige a revisão vista e é só do mestre", async () => {
        const created = await create()
        const before = await player(created.id)
        m.publish.mockClear()
        const marked = await data(call(`entries/${created.id}/happened`, "POST", { happened: true }, { rev: created.revision }))
        expect(marked).toMatchObject({ happened: true, revision: created.revision + 1 })
        expect(m.publish).toHaveBeenCalledExactlyOnceWith([campaignsUserChannel(U.gm)], CAMPAIGN_EVENTS.journal, { campaignId: id })
        expect(await player(created.id)).toEqual(before)
        expect(JSON.stringify(before)).not.toContain("happened")
        expect((await call(`entries/${created.id}/happened`, "POST", { happened: false }, { rev: created.revision })).status).toBe(409)
        expect((await call(`entries/${created.id}/happened`, "POST", { happened: false }, { rev: marked.revision, as: U.A })).status).toBe(403)
        // Quem salva sem informar o campo não o apaga.
        expect((await save(created.id, marked.revision, { title: "Outro" })).happened).toBe(true)
        expect(await data(call(`entries/${created.id}/versions`))).toHaveLength(1)
    })

    it("exclusão lógica tira a entrada de todas as leituras", async () => {
        const created = await create()
        await data(call(`entries/${created.id}`, "DELETE", undefined, { rev: created.revision }))
        expect((await call(`entries/${created.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await call(`entries/${created.id}`)).status).toBe(404)
        expect((await data(call("search?q=dragao"))).entries.items).toEqual([])
    })
})

describe("anexos, retrato e saída da campanha", () => {
    async function withAttachment(memberIds: string[]) {
        const asset = await Assets.create({ campaignId: id, createdBy: U.gm, memberId: "gm-member", name: "Mapa.png", mime: "image/png", key: "k/mapa.png", thumbnail: "k/mapa-t.png", origin: "upload", status: "ready", size: 3 })
        const created = await create({ kind: "item", title: "Mapa", attachments: [String(asset._id)], visibility: { mode: "members", memberIds } })
        return { entryId: created.id, assetId: String(asset._id) }
    }

    it("anexo só sai pela entrada que o leitor vê", async () => {
        const { entryId, assetId } = await withAttachment([a])
        const ok = await call(`entries/${entryId}/attachments/${assetId}`, "GET", undefined, { as: U.A })
        expect(ok.status).toBe(200)
        expect(ok.headers.get("Cache-Control")).toContain("no-store")
        expect((await call(`entries/${entryId}/attachments/${assetId}`, "GET", undefined, { as: U.B })).status).toBe(404)
        expect((await data(call("gallery", "GET", undefined, { as: U.B })))).toEqual([])
        expect((await data(call("gallery", "GET", undefined, { as: U.A })))).toHaveLength(1)
    })

    it("acesso revogado enquanto o arquivo abre = 404 e o corpo é descartado", async () => {
        const { entryId, assetId } = await withAttachment([a])
        const cancel = vi.fn(async () => undefined)
        m.read.mockImplementationOnce(async () => {
            await MemberModel.updateOne({ _id: a }, { $set: { status: "removed" } })
            return { contentType: "image/png", body: { cancel } }
        })
        expect((await call(`entries/${entryId}/attachments/${assetId}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect(cancel).toHaveBeenCalled()
    })

    it("o jogador não recebe o vínculo com a ficha, só o retrato, que é uma cópia própria", async () => {
        const npcId = new mongoose.Types.ObjectId()
        await Npcs.collection.insertOne({ _id: npcId, campaignId: id, active: true, statBlock: { name: "Mascarado" }, portraitKey: "npc/mascara", instanceNumber: 1 } as never)
        const input = { title: "O vulto", subject: { kind: "npc", id: String(npcId) } }
        const created = await create(input)
        const copy = m.copy.mock.calls[0]![1]
        expect(m.copy).toHaveBeenCalledExactlyOnceWith("npc/mascara", copy)
        await Npcs.collection.updateOne({ _id: npcId }, { $set: { "statBlock.name": "Duque Arven", portraitKey: "npc/duque" } })

        const seen = await player(created.id)
        expect(seen).toMatchObject({ title: "O vulto", subject: null, portraitUrl: expect.any(String) })
        for (const secret of [copy, "Mascarado", "Duque Arven", String(npcId)]) expect(JSON.stringify(seen)).not.toContain(secret)
        expect((await call(`entries/${created.id}/portrait`, "GET", undefined, { as: U.A })).status).toBe(200)
        expect(m.read).toHaveBeenLastCalledWith(copy)
        expect((await data(call(`entries/${created.id}`))).subject.name).toBe("Duque Arven")

        const saved = await save(created.id, created.revision, input)
        expect(JSON.stringify(await player(created.id))).not.toMatch(/Mascarado|Duque Arven/)
        expect(m.copy).toHaveBeenLastCalledWith("npc/duque", expect.any(String))
        expect(m.remove).toHaveBeenCalledExactlyOnceWith(copy)
        // A imagem de origem é a mesma: salvar de novo não copia outra vez.
        const again = await save(created.id, saved.revision, { ...input, body: "Outro texto." })
        expect(m.copy).toHaveBeenCalledTimes(2)
        const second = m.copy.mock.calls[1]![1]
        await save(created.id, again.revision, { ...input, body: "Outro texto.", visibility: master })
        expect(m.remove).toHaveBeenLastCalledWith(second)
    })

    it("retrato que não copiou não impede salvar, avisa o mestre e a próxima gravação tenta de novo", async () => {
        const npcId = new mongoose.Types.ObjectId()
        await Npcs.collection.insertOne({ _id: npcId, campaignId: id, active: true, statBlock: { name: "Vulto" }, portraitKey: "npc/vulto", instanceNumber: 1 } as never)
        const input = { title: "O vulto", subject: { kind: "npc", id: String(npcId) } }
        m.copy.mockRejectedValueOnce(new Error("storage fora"))
        const created = await create(input)
        expect((await player(created.id)).portraitUrl).toBeNull()
        expect((await data(call(`entries/${created.id}`))).master.portraitFailed).toBe(true)
        await save(created.id, created.revision, input)
        expect((await player(created.id)).portraitUrl).toEqual(expect.any(String))
        expect((await data(call(`entries/${created.id}`))).master.portraitFailed).toBe(false)
    })

    it("apelido secreto fica só com o mestre: some do texto, da busca, das etiquetas e do vínculo dos jogadores", async () => {
        const npcId = new mongoose.Types.ObjectId()
        await Npcs.collection.insertOne({ _id: npcId, campaignId: id, active: true, statBlock: { name: "Duque Arven" }, portraitKey: "npc/duque", instanceNumber: 1 } as never)
        const aliases = [{ name: "Duque Arven", secret: true }, { name: "O Vulto", secret: false }]
        const input = { title: "Encapuzado", body: "Na verdade é o DUQUE  ARVEN, não o duque arvense.", tags: ["duque arven", "vilão"], aliases, timeline: { order: 1, label: "Baile do Duque Arven" }, subject: { kind: "npc", id: String(npcId) } }
        const created = await create(input)
        expect(await player(created.id)).toMatchObject({ body: "Na verdade é o [oculto], não o duque arvense.", tags: ["vilão"], aliases: ["O Vulto"], subject: null, portraitUrl: null, timeline: { label: "Baile do [oculto]" } })
        expect(m.copy).not.toHaveBeenCalled()
        expect((await data(call("search?q=duque arven,", "GET", undefined, { as: U.A }))).entries.items).toEqual([])
        expect((await data(call("search?q=vulto", "GET", undefined, { as: U.A }))).entries.items).toHaveLength(1)
        expect(JSON.stringify((await JournalEntries.findById(created.id).lean())!.publication)).not.toMatch(/duque\s+arven\b/i)
        expect((await data(call(`entries/${created.id}`))).master.secretAliases).toEqual(["Duque Arven"])
        expect((await data(call("search?q=duque arven"))).entries.items).toHaveLength(1)
        // Restaurar a versão devolve o apelido secreto ao texto do mestre.
        const edited = await save(created.id, created.revision, { title: "Encapuzado", body: "Um nobre." })
        expect((await data(call(`entries/${created.id}/versions/1/restore`, "POST", {}, { rev: edited.revision }))).aliases).toEqual(aliases)
        expect(JSON.stringify(await player(created.id))).not.toMatch(/arven\b/i)
    })

    it("título com apelido secreto só salva como “Só mestre”, e apelidos repetidos são recusados", async () => {
        const input = { title: "Duque Arven", aliases: [{ name: "duque árven", secret: true }] }
        expect((await call("entries", "POST", entry(input))).status).toBe(400)
        const created = await create({ ...input, visibility: master })
        await save(created.id, created.revision, input, 400)
        expect((await JournalEntries.findById(created.id).lean())!).toMatchObject({ publication: null, visibility: { mode: "master" } })
        expect((await call("entries", "POST", entry({ aliases: [{ name: "Vulto" }, { name: "vulto" }] }))).status).toBe(400)
    })

    it("quem sai perde as concessões por destinatário e não as recupera", async () => {
        const created = await create({ title: "Bilhete", visibility: { mode: "members", memberIds: [a, b] } })
        await removeMember(id, U.A)
        expect((await JournalEntries.findById(created.id).lean())!.visibility.memberIds).toEqual([b])
        expect((await call("entries", "GET", undefined, { as: U.A })).status).toBe(404)
        expect(titles(await data(call("entries", "GET", undefined, { as: U.B })))).toEqual(["Bilhete"])
    })
})

describe("estado atual", () => {
    it("rascunho do estado é do mestre; jogador lê só o publicado", async () => {
        await data(call("state", "PUT", { scene: "Ponte", location: "Rio", situation: "Cercados", pendingDecision: "Lutar?" }, { rev: 0 }))
        const before = await data(call("state", "GET", undefined, { as: U.A }))
        expect(before).toMatchObject({ scene: "", publishedAt: null })
        expect(before.draft).toBeUndefined()
        expect((await data(call("search?q=cercados", "GET", undefined, { as: U.A }))).state).toBeNull()
        await data(call("state/publish", "POST", {}, { rev: 1 }))
        expect(await data(call("state", "GET", undefined, { as: U.A }))).toMatchObject({ scene: "Ponte", pendingDecision: "Lutar?" })
        expect((await call("state", "PUT", { scene: "x" }, { as: U.A, rev: 2 })).status).toBe(403)
    })
})

describe("notas pessoais", () => {
    const note = (over: Record<string, unknown> = {}) => ({ title: "Suspeita", body: "O taverneiro mente.", entryId: null, sharedWithMaster: false, ...over })

    it("só o autor lê e edita; o mestre lê apenas as compartilhadas", async () => {
        const mine = await data(call("notes", "POST", note(), { as: U.A }), 201)
        const shared = await data(call("notes", "POST", note({ title: "Para o mestre", sharedWithMaster: true }), { as: U.A }), 201)
        expect(titles(await data(call("notes", "GET", undefined, { as: U.B })))).toEqual([])
        expect((await data(call("search?q=taverneiro", "GET", undefined, { as: U.B }))).notes.items).toEqual([])
        const master = await data(call("notes"))
        expect(titles(master)).toEqual(["Para o mestre"])
        expect(master.items[0]).toMatchObject({ shared: true, author: "Jogador" })
        expect((await call(`notes/${shared.id}`, "PATCH", note({ title: "Mestre editou" }), { rev: shared.revision })).status).toBe(404)
        expect((await call(`notes/${mine.id}`, "DELETE", undefined, { as: U.B, rev: mine.revision })).status).toBe(404)
        expect((await data(call(`notes/${mine.id}`, "PATCH", note({ title: "Atualizada" }), { as: U.A, rev: mine.revision }))).title).toBe("Atualizada")
    })

    it("nota não se vincula a entrada que o autor não vê e não revela links invisíveis", async () => {
        const hidden = await create({ title: "Oculta", visibility: master })
        expect((await call("notes", "POST", note({ entryId: hidden.id }), { as: U.A })).status).toBe(400)
        const created = await data(call("notes", "POST", note({ body: `Ver [oculta](#diario:npc:${hidden.id})` }), { as: U.A }), 201)
        expect(created.body).toBe("Ver oculta")
    })

    it("compartilhar com o mestre avisa o mestre; nota privada avisa só o autor", async () => {
        await data(call("notes", "POST", note(), { as: U.A }), 201)
        expect(m.publish).toHaveBeenLastCalledWith([campaignsUserChannel(U.A)], CAMPAIGN_EVENTS.journal, { campaignId: id })
        await data(call("notes", "POST", note({ sharedWithMaster: true }), { as: U.A }), 201)
        expect(new Set(m.publish.mock.lastCall![0])).toEqual(new Set([U.gm, U.A].map(campaignsUserChannel)))
        expect(JSON.stringify(m.audit.mock.calls)).not.toMatch(/taverneiro/)
    })
})

describe("medição (DND-108)", () => {
    const secret = "Escondida\n\n> [!segredo] Traição\n> Ele é o vilão."
    it("gravar só para o mestre não conta como publicação", async () => {
        collect()
        const before = { save: outcomes("journal.save"), publish: outcomes("journal.publish") }
        const gained = () =>
            Object.fromEntries(
                (["save", "publish"] as const).map((name) => [name, Object.fromEntries(Object.entries(outcomes(`journal.${name}`)).map(([key, value]) => [key, value - (before[name][key] ?? 0)]).filter(([, value]) => value))]),
            )
        const operation = crypto.randomUUID()
        const { id: entryId, revision } = await create({ visibility: master, body: secret }, { operation })
        await create({ visibility: master, body: secret }, { operation })
        expect(gained()).toEqual({ save: { ok: 1 }, publish: {} })
        const edited = await save(entryId, revision, { visibility: master, body: "Outro texto." })
        expect(gained()).toEqual({ save: { ok: 2 }, publish: {} })
        // Passar a mostrar é publicar; editar o que está à vista também.
        const shown = await save(entryId, edited.revision, { visibility: party, body: "Outro texto." })
        const again = await save(entryId, shown.revision, { visibility: party, body: "Texto novo." })
        expect(gained()).toEqual({ save: { ok: 2 }, publish: { ok: 2 } })
        // Recolher não mostra nada a ninguém.
        await save(entryId, again.revision, { visibility: master, body: "Texto novo." })
        expect(gained()).toEqual({ save: { ok: 3 }, publish: { ok: 2 } })
        await save(entryId, 1, { visibility: party }, 409)
        expect(gained()).toEqual({ save: { ok: 3 }, publish: { ok: 2, conflict: 1 } })
        const open = await create()
        expect(gained()).toEqual({ save: { ok: 3 }, publish: { ok: 3, conflict: 1 } })
        // Restaurar uma versão não passa por salvar, e também muda o que os jogadores leem. Excluir, não.
        const renamed = await save(open.id, open.revision, { title: "Segunda" })
        const restored = await data(call(`entries/${open.id}/versions/1/restore`, "POST", {}, { rev: renamed.revision }))
        expect(gained()).toEqual({ save: { ok: 3 }, publish: { ok: 5, conflict: 1 } })
        await data(call(`entries/${open.id}`, "DELETE", undefined, { rev: restored.revision }))
        expect(gained()).toEqual({ save: { ok: 3 }, publish: { ok: 5, conflict: 1 } })
    })
})
