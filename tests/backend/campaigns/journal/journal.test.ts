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
import { journalRoute } from "@/features/campaigns/server/journal/route"
import { removeMember } from "@/features/campaigns/server/members"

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
}, 30000)

beforeEach(async () => {
    vi.clearAllMocks()
    m.user = U.gm
    m.permissions = ["campaigns.play", "campaigns.journal.agent"]
    m.realUserId = undefined
    m.read.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array([1, 2, 3])).body }))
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

async function publish(entryId: string, revision: number, correction = "") {
    return data(call(`entries/${entryId}/publish`, "POST", { correction }, { rev: revision })) as Promise<{ revision: number }>
}

const titles = (page: { items: { title: string }[] }) => page.items.map((item) => item.title)

describe("visibilidade das entradas", () => {
    it("rascunho fica só com o mestre: lista, detalhe, busca, contagens e cronologia do jogador não o revelam", async () => {
        const draft = await create({ timeline: { order: 1, label: "Dia 1" } })
        expect(titles(await data(call("entries")))).toEqual(["Dragão Vermelho"])
        expect(titles(await data(call("entries", "GET", undefined, { as: U.A })))).toEqual([])
        expect((await call(`entries/${draft.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await call(`entries/${draft.id}/draft`, "GET", undefined, { as: U.A })).status).toBe(404)
        const search = await data(call("search?q=dragao", "GET", undefined, { as: U.A }))
        expect(search.entries.items).toEqual([])
        const summary = await data(call("summary", "GET", undefined, { as: U.A }))
        expect(summary.counts.npc).toBe(0)
        expect(summary.members).toBeUndefined()
        expect(await data(call("timeline", "GET", undefined, { as: U.A }))).toEqual([])
    })

    it("publica para o grupo, para destinatários escolhidos ou só para o mestre", async () => {
        const party = await create({ title: "Taverna" })
        await publish(party.id, party.revision)
        const secret = await create({ title: "Pista de Ana", visibility: { mode: "members", memberIds: [a] } })
        await publish(secret.id, secret.revision)
        const master = await create({ title: "Plano do vilão", visibility: { mode: "master", memberIds: [] } })
        await publish(master.id, master.revision)

        expect(titles(await data(call("entries", "GET", undefined, { as: U.A }))).sort()).toEqual(["Pista de Ana", "Taverna"])
        expect(titles(await data(call("entries", "GET", undefined, { as: U.B })))).toEqual(["Taverna"])
        expect((await call(`entries/${secret.id}`, "GET", undefined, { as: U.B })).status).toBe(404)
        expect((await call(`entries/${master.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await data(call("summary", "GET", undefined, { as: U.B }))).counts.npc).toBe(1)
        expect((await data(call("search?q=pista", "GET", undefined, { as: U.B }))).entries.items).toEqual([])
        expect((await data(call("search?q=pista", "GET", undefined, { as: U.A }))).entries.items).toHaveLength(1)
    })

    it("busca sem acento e sem diferença de maiúsculas", async () => {
        const created = await create({ title: "Ponte de Pedra", body: "O dragão dorme sob a PONTE." })
        await publish(created.id, created.revision)
        const hits = await data(call("search?q=DRAGAO", "GET", undefined, { as: U.A }))
        expect(hits.entries.items.map((item: { title: string }) => item.title)).toEqual(["Ponte de Pedra"])
        expect(hits.entries.items[0].excerpt).toContain("dragão")
        expect((await call("search?q=a", "GET", undefined, { as: U.A })).status).toBe(400)
    })

    it("correção: o jogador segue lendo a versão publicada até o mestre publicar de novo", async () => {
        const created = await create({ title: "Mapa antigo" })
        const v1 = await publish(created.id, created.revision)
        const edited = await data(call(`entries/${created.id}`, "PATCH", entry({ title: "Mapa novo", body: "Segredo revelado" }), { rev: v1.revision }))
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))).title).toBe("Mapa antigo")
        expect((await data(call("search?q=segredo", "GET", undefined, { as: U.A }))).entries.items).toEqual([])
        await publish(created.id, edited.revision, "Corrigido o nome")
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))).title).toBe("Mapa novo")
        const versions = await data(call(`entries/${created.id}/versions`))
        expect(versions.map((row: { version: number; correction: string }) => [row.version, row.correction])).toEqual([
            [2, "Corrigido o nome"],
            [1, ""],
        ])
        expect((await call(`entries/${created.id}/versions`, "GET", undefined, { as: U.A })).status).toBe(404)
    })

    it("links internos e relações para algo invisível viram texto puro ou somem", async () => {
        const hidden = await create({ title: "Covil secreto", kind: "location", visibility: { mode: "master", memberIds: [] } })
        const shown = await create({ title: "Vila", kind: "location" })
        await publish(shown.id, shown.revision)
        const main = await create({
            title: "Rumores",
            kind: "event",
            body: `Fale do [covil](#diario:location:${hidden.id}) e da [vila](#diario:location:${shown.id}).`,
            relations: [
                { entryId: hidden.id, label: "esconde" },
                { entryId: shown.id, label: "perto de" },
            ],
        })
        await publish(main.id, main.revision)
        const dto = await data(call(`entries/${main.id}`, "GET", undefined, { as: U.A }))
        expect(dto.body).toContain(`Fale do covil e da [vila](#diario:location:${shown.id})`)
        expect(dto.body).not.toContain(hidden.id)
        expect(dto.relations.map((relation: { title: string }) => relation.title)).toEqual(["Vila"])
        expect(JSON.stringify(dto)).not.toContain("Covil secreto")
        const master = await data(call(`entries/${main.id}`))
        expect(master.relations).toHaveLength(2)
    })

    it("trechos da busca, da cronologia e das notas não levam o destino dos links internos", async () => {
        const hidden = await create({ title: "Covil secreto", kind: "location", visibility: { mode: "master", memberIds: [] } })
        const main = await create({ title: "Rumores", kind: "event", body: `Fale do [covil](#diario:location:${hidden.id}) hoje.`, timeline: { order: 1, label: "Dia 1" } })
        await publish(main.id, main.revision)
        await data(call("notes", "POST", { title: "Minha", body: `Rever o [covil](#diario:location:${hidden.id})`, entryId: null, sharedWithMaster: false }, { as: U.A }), 201)
        const found = await data(call("search?q=covil", "GET", undefined, { as: U.A }))
        expect(found.entries.items[0].excerpt).toBe("Fale do covil hoje.")
        expect(found.notes.items[0].excerpt).toBe("Rever o covil")
        const line = await data(call("timeline", "GET", undefined, { as: U.A }))
        expect(line[0].excerpt).toBe("Fale do covil hoje.")
        expect(JSON.stringify([found, line])).not.toMatch(new RegExp(`${hidden.id}|#diario`))
        // O índice também não guarda o destino: o id e o tipo do alvo não são pesquisáveis.
        for (const q of [hidden.id, "diario:location"]) expect((await data(call(`search?q=${q}`, "GET", undefined, { as: U.A }))).entries.items).toEqual([])
    })

    it("mudar o tipo do rascunho não muda nada para o jogador até publicar", async () => {
        const created = await create({ title: "Estranho", kind: "npc" })
        const v1 = await publish(created.id, created.revision)
        const before = await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))
        expect(before).not.toHaveProperty("revision")
        const edited = await data(call(`entries/${created.id}`, "PATCH", entry({ title: "Estranho", kind: "quest", status: "active" }), { rev: v1.revision }))
        expect(await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))).toEqual(before)
        expect(titles(await data(call("entries?kind=npc", "GET", undefined, { as: U.A })))).toEqual(["Estranho"])
        expect(titles(await data(call("entries?kind=quest", "GET", undefined, { as: U.A })))).toEqual([])
        expect((await data(call("search?q=estranho", "GET", undefined, { as: U.A }))).entries.items[0].kind).toBe("npc")
        expect(await data(call("summary", "GET", undefined, { as: U.A }))).toMatchObject({ counts: { npc: 1, quest: 0 }, activeQuests: [] })
        expect((await data(call("summary"))).counts).toMatchObject({ npc: 0, quest: 1 })
        const v2 = await publish(created.id, edited.revision)
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))).kind).toBe("quest")
        expect((await data(call(`entries/${created.id}/versions/1/restore`, "POST", {}, { rev: v2.revision }))).kind).toBe("npc")
    })

    it("mudar a visibilidade vale na hora para a versão publicada e avisa só os afetados", async () => {
        const created = await create({ title: "Carta", visibility: { mode: "members", memberIds: [a] } })
        const published = await publish(created.id, created.revision)
        m.publish.mockClear()
        await data(call(`entries/${created.id}`, "PATCH", entry({ title: "Carta", visibility: { mode: "members", memberIds: [b] } }), { rev: published.revision }))
        expect((await call(`entries/${created.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.B }))).title).toBe("Carta")
        expect(m.publish).toHaveBeenCalledTimes(1)
        const [channels, event, payload] = m.publish.mock.calls[0]!
        expect(new Set(channels)).toEqual(new Set([U.gm, U.A, U.B].map(campaignsUserChannel)))
        expect(event).toBe(CAMPAIGN_EVENTS.journal)
        expect(payload).toEqual({ campaignId: id })
    })

    it("rascunho avisa só o mestre e a auditoria não leva título nem corpo", async () => {
        await create({ title: "Nome sigiloso", body: "Corpo sigiloso" })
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
        await publish(created.id, created.revision)
        const player = await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))
        expect(player.sources.map((source: { recordingId: string; link: string }) => [source.recordingId, source.link])).toEqual([["rec-shared", `/campanhas/${id}/sessoes/rec-shared?at=5000`]])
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

    it("restaurar versão volta o rascunho sem mudar o publicado", async () => {
        const created = await create({ title: "Primeira" })
        const v1 = await publish(created.id, created.revision)
        const edited = await data(call(`entries/${created.id}`, "PATCH", entry({ title: "Segunda" }), { rev: v1.revision }))
        const v2 = await publish(created.id, edited.revision)
        const restored = await data(call(`entries/${created.id}/versions/1/restore`, "POST", {}, { rev: v2.revision }))
        expect(restored.title).toBe("Primeira")
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))).title).toBe("Segunda")
    })

    it("despublicar e publicar de novo segue a sequência de versões", async () => {
        const created = await create({ title: "Primeira" })
        const v1 = await publish(created.id, created.revision)
        const off = await data(call(`entries/${created.id}/unpublish`, "POST", {}, { rev: v1.revision }))
        expect((await call(`entries/${created.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        const edited = await data(call(`entries/${created.id}`, "PATCH", entry({ title: "Corrigida" }), { rev: off.revision }))
        await publish(created.id, edited.revision)
        expect((await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))).title).toBe("Corrigida")
        expect((await data(call(`entries/${created.id}`))).master.version).toBe(2)
        const versions = await data(call(`entries/${created.id}/versions`))
        expect(versions.map((row: { version: number; title: string }) => [row.version, row.title])).toEqual([[2, "Corrigida"], [1, "Primeira"]])
    })

    it("exclusão lógica tira a entrada de todas as leituras", async () => {
        const created = await create()
        const published = await publish(created.id, created.revision)
        await data(call(`entries/${created.id}`, "DELETE", undefined, { rev: published.revision }))
        expect((await call(`entries/${created.id}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await call(`entries/${created.id}`)).status).toBe(404)
        expect((await data(call("search?q=dragao"))).entries.items).toEqual([])
    })
})

describe("anexos, retrato e saída da campanha", () => {
    async function withAttachment(memberIds: string[]) {
        const asset = await Assets.create({ campaignId: id, createdBy: U.gm, memberId: "gm-member", name: "Mapa.png", mime: "image/png", key: "k/mapa.png", thumbnail: "k/mapa-t.png", origin: "upload", status: "ready", size: 3 })
        const created = await create({ kind: "item", title: "Mapa", attachments: [String(asset._id)], visibility: { mode: "members", memberIds } })
        await publish(created.id, created.revision)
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

    it("o jogador vê o vínculo pelo título publicado, sem nome nem id da ficha, e o retrato é uma cópia da publicação", async () => {
        const npcId = new mongoose.Types.ObjectId()
        await Npcs.collection.insertOne({ _id: npcId, campaignId: id, active: true, statBlock: { name: "Mascarado" }, portraitKey: "npc/mascara", instanceNumber: 1 } as never)
        const created = await create({ title: "O vulto", subject: { kind: "npc", id: String(npcId) } })
        const v1 = await publish(created.id, created.revision)
        const copy = m.copy.mock.calls[0]![1]
        expect(m.copy).toHaveBeenCalledExactlyOnceWith("npc/mascara", copy)
        await Npcs.collection.updateOne({ _id: npcId }, { $set: { "statBlock.name": "Duque Arven", portraitKey: "npc/duque" } })

        const player = await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))
        expect(player.subject).toEqual({ kind: "npc", name: "O vulto", portraitUrl: expect.any(String) })
        for (const secret of [copy, "Mascarado", "Duque Arven", String(npcId)]) expect(JSON.stringify(player)).not.toContain(secret)
        expect((await call(`entries/${created.id}/portrait`, "GET", undefined, { as: U.A })).status).toBe(200)
        expect(m.read).toHaveBeenLastCalledWith(copy)
        expect((await data(call(`entries/${created.id}`))).subject.name).toBe("Duque Arven")

        await publish(created.id, v1.revision)
        expect(JSON.stringify(await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A })))).not.toMatch(/Mascarado|Duque Arven/)
        expect(m.remove).toHaveBeenCalledExactlyOnceWith(copy)
    })

    it("apelido secreto fica só com o mestre: some do texto, da busca, das etiquetas e do vínculo publicados", async () => {
        const npcId = new mongoose.Types.ObjectId()
        await Npcs.collection.insertOne({ _id: npcId, campaignId: id, active: true, statBlock: { name: "Duque Arven" }, portraitKey: "npc/duque", instanceNumber: 1 } as never)
        const aliases = [{ name: "Duque Arven", secret: true }, { name: "O Vulto", secret: false }]
        const input = { title: "Encapuzado", body: "Na verdade é o DUQUE  ARVEN, não o duque arvense.", tags: ["duque arven", "vilão"], aliases, timeline: { order: 1, label: "Baile do Duque Arven" }, subject: { kind: "npc", id: String(npcId) } }
        const created = await create(input)
        const published = await publish(created.id, created.revision)
        const player = await data(call(`entries/${created.id}`, "GET", undefined, { as: U.A }))
        expect(player).toMatchObject({ body: "Na verdade é o [oculto], não o duque arvense.", tags: ["vilão"], aliases: ["O Vulto"], subject: null, timeline: { label: "Baile do [oculto]" } })
        expect(m.copy).not.toHaveBeenCalled()
        expect((await data(call("search?q=duque arven,", "GET", undefined, { as: U.A }))).entries.items).toEqual([])
        expect((await data(call("search?q=vulto", "GET", undefined, { as: U.A }))).entries.items).toHaveLength(1)
        expect(JSON.stringify((await JournalEntries.findById(created.id).lean())!.publication)).not.toMatch(/duque\s+arven\b/i)
        const master = await data(call(`entries/${created.id}`))
        expect(master.master.secretAliases).toEqual(["Duque Arven"])
        expect((await data(call("search?q=duque arven"))).entries.items).toHaveLength(1)
        // Restaurar a versão devolve o apelido secreto ao rascunho do mestre.
        expect((await data(call(`entries/${created.id}/versions/1/restore`, "POST", {}, { rev: published.revision }))).aliases).toEqual(aliases)
    })

    it("título com apelido secreto não é publicado e apelidos repetidos são recusados", async () => {
        const created = await create({ title: "Duque Arven", aliases: [{ name: "duque árven", secret: true }] })
        expect((await call(`entries/${created.id}/publish`, "POST", { correction: "" }, { rev: created.revision })).status).toBe(400)
        expect((await call("entries", "POST", entry({ aliases: [{ name: "Vulto" }, { name: "vulto" }] }))).status).toBe(400)
    })

    it("quem sai perde as concessões por destinatário e não as recupera", async () => {
        const created = await create({ title: "Bilhete", visibility: { mode: "members", memberIds: [a, b] } })
        await publish(created.id, created.revision)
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
        const hidden = await create({ title: "Oculta", visibility: { mode: "master", memberIds: [] } })
        await publish(hidden.id, hidden.revision)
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
