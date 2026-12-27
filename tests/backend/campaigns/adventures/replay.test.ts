import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { GET as pregenRoute } from "@/app/api/campaigns/[id]/pregens/[[...path]]/route"
import { idsOf } from "@/features/campaigns/adventures/refs"
import type { CopyRequest } from "@/features/campaigns/adventures/schema"
import type { CopyContentDto, CopyFilesDto, CopyPreviewDto, CopySourceDto, CopyTextDto, PendingTextsDto } from "@/features/campaigns/adventures/types"
import type { TextUse } from "@/features/campaigns/adventures/constants"
import { CampaignModel } from "@/features/campaigns/models"
import { EMPTY_CONTENT } from "@/features/campaigns/history/types"
import { historyItems, withdrawnSessionOf } from "@/features/campaigns/models/history"
import { historyRoute } from "@/features/campaigns/server/history/route"
import { copies, copyGroups, copyPieces } from "@/features/campaigns/models/adventures"
import { JournalEntries, JournalVersions } from "@/features/campaigns/models/journal"
import { MapAssets, Maps } from "@/features/campaigns/models/maps"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { Pregens } from "@/features/campaigns/models/pregens"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionVersions } from "@/features/campaigns/models/session-prep"
import { sessionRoutes } from "@/features/campaigns/models/session-routes"
import { holdCopyWorker } from "@/features/campaigns/server/adventures/wake"
import { listMyCampaigns } from "@/features/campaigns/server/dto"
import { scenePrint } from "@/features/campaigns/session-routes/effective"
import { fresh, preparation, results } from "../../telemetry/signals"
import { P } from "../plan/build"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, storage, U } from "../world/mocks"
import { adventure, api, ask, campaign, clear, copy, dump, into, LIVED, planOf, request, seed, settle, status, titled, type Seeded } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("../world/mocks")).U), notifyScenes: vi.fn() }))

const pregens = caller("pregens", pregenRoute as unknown as Handler)
const gone = () => Object.assign(new Error("sumiu"), { name: "NoSuchKey" })
const text = (value: unknown) => JSON.stringify(value)
const replay = (over: Partial<CopyRequest> = {}, name = "Mesa de sábado") => request(campaign(name), { replay: true, ...over })
const preview = (body: object) => read(api("preview", "POST", body)) as Promise<CopyPreviewDto>
const content = (id: string, version = "prepared") => read(api(`sources/${id}?version=${version}`)) as Promise<CopyContentDto>
/** A decisão do mestre para cada texto que a prévia mostrou. */
const decide = (texts: readonly CopyTextDto[], use: (row: CopyTextDto) => TextUse = () => "keep") => texts.map((row) => ({ key: row.key, print: row.print, use: use(row) }))
/** O pedido como a tela o manda: com a decisão sobre cada texto da prévia. */
const checked = async (over: Partial<CopyRequest> = {}, name?: string) => {
    const body = replay(over, name)
    return { ...body, review: decide((await preview(body)).texts) }
}

let s: Seeded
let hero: { template: string; portrait: string; extra: string }
setupWorld()

/** Dois caminhos de duração na Noite 1 e o banco de preparados, já usados pelo primeiro grupo. */
async function prepareMore() {
    const extra = randomUUID()
    const blocks = await sessionBlocks().find({ campaignId: world.id }).toArray()
    const script = blocks.map((row) => ({ id: row._id, sceneId: row.sceneId, order: row.order, content: row.content, locked: row.locked, removed: row.removed }))
    const print = scenePrint({ id: P("Salão"), title: "Salão", summary: "O salão do duque.", involved: [] }, script)
    const essential = { target: 120, scenes: [{ id: P("Salão"), mode: "condense" as const, minutes: 20, how: "Vá direto ao duque.", transition: "A porta se abre.", locked: true, print }], clues: [], extras: [] }
    const extended = { target: 300, scenes: [], clues: [], extras: [{ id: extra, title: "Jardim", summary: "Um passeio.", text: "Rosas negras.", minutes: 15, after: P("Salão"), involved: [s.duke], sceneId: s.scene, imageId: null, locked: true }] }
    await sessionRoutes().insertOne({ _id: P("Noite 1"), campaignId: world.id, routes: { essential, extended }, added: [], applied: { key: "essential", plan: essential }, revision: 3, updatedAt: 1 })

    const add = async (name: string) => ((await read(pregens("", "POST", { operation: op(), sheet: { name } }))) as { _id: string })._id
    const [template, draft] = [await add("Mira"), await add("RASCUNHO-DA-IA")]
    const portrait = `campaigns/${world.id}/characters/mira`
    await Pregens.updateOne({ _id: template }, {
        $set: {
            available: true, claimedBy: world.a, characterId: s.hero, claimedAt: new Date(), portraitKey: portrait, conditions: ["Caído"], sourceSheetId: "c00000000000000000000001",
            brief: { public: { concept: "Batedora", role: null, hook: "Procura o irmão.", relations: [{ name: "Tam", text: "Irmão." }] }, holder: { motivation: "Vingança", knowledge: "", secrets: "É filha do duque.", roleplay: "", combat: "" }, master: { ties: `Ligada a [Varn](#diario:${s.duke}).`, notes: "" } },
        },
    }, { strict: false })
    await Pregens.updateOne({ _id: draft }, { $set: { review: true } })
    return { template, portrait, extra }
}

beforeEach(async () => {
    holdCopyWorker(true)
    storage.copyFile.mockReset().mockResolvedValue(undefined)
    storage.deleteFile.mockReset().mockResolvedValue(undefined)
    storage.headFile.mockReset().mockResolvedValue({})
    await Promise.all([clear(), AuditLog.deleteMany({})])
    s = await seed()
    hero = await prepareMore()
    vi.clearAllMocks()
})

describe("a campanha nova não conta a história do primeiro grupo", () => {
    it.each(["original", "prepared"] as const)("versão %s: nada vivido e nenhum id da origem", async (version) => {
        const id = await copy(await checked({ version }))
        const everything = await dump(id)
        const origin = new Set([...idsOf(Object.values(await dump(world.id)).flat().map((row) => row._id)), world.id])
        origin.delete(U.gm)
        for (const mark of [...LIVED, "RASCUNHO-DA-IA"]) expect(text(everything), mark).not.toContain(mark)
        expect([...idsOf(everything)].filter((found) => origin.has(found))).toEqual([])
        for (const name of ["campaign_characters", "campaign_plays", "campaign_journal_notes", "campaign_session_route_runs", "campaign_pregen_drafts"]) expect(everything[name], name).toBeUndefined()
        const saved = (await CampaignModel.findById(id).lean())!
        expect(saved).toMatchObject({ copiedFrom: world.id, copiedVersion: { version } })
    })

    it("guarda a versão e a revisão, e depois disso as campanhas não se acompanham", async () => {
        const id = await copy(await checked())
        const saved = (await CampaignModel.findById(id).lean())!
        expect(saved.copiedVersion).toMatchObject({ version: "prepared", revision: 4 })
        await JournalEntries.updateOne({ _id: s.duke }, { $set: { "draft.body": "Mudou na origem." } })
        expect((await titled(id, "Duque Varn")).draft.body).toContain("Senhor da ponte")
        await JournalEntries.updateOne({ campaignId: id, "draft.title": "Duque Varn" }, { $set: { "draft.body": "Mudou no destino." } })
        expect((await JournalEntries.findById(s.duke).lean())!.draft.body).toBe("Mudou na origem.")
    })

    it("começar de uma aventura antiga, sem origem nem formato, continua funcionando", async () => {
        const base = await copy(request(adventure()))
        await CampaignModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(base) }, { $unset: { copiedVersion: 1, format: 1, defaults: 1 } })
        expect(await content(base)).toMatchObject({ format: null, origin: { id: world.id, version: null } })
        const id = await copy(await checked({ sourceId: base }))
        expect((await planOf(id)).nodes.map((node) => node.title)).toContain("Salão")
    })

    it("a aventura guarda o formato, o previsto e o grupo esperado da campanha", async () => {
        const expectedParty = { size: 6, level: 4, difficulty: "high" }
        await CampaignModel.updateOne({ _id: world.id }, { $set: { expectedParty, format: "one_shot", defaults: { sessions: 1, minutes: 240, players: 5, level: 3, experience: null } } })
        const base = await copy(request(adventure()))
        expect(await content(base)).toMatchObject({ format: "one_shot", defaults: { players: 5, level: 3 }, expected: expectedParty, origin: { id: world.id, name: "Ravenloft", version: "prepared" } })
        expect((await listMyCampaigns(U.gm)).find((row) => row.id === base)!.adventure!.played).toBe(true)
    })
})

describe("o formato e o previsto da aventura (DND-182)", () => {
    const planned = { sessions: 1, minutes: 300, players: 5, level: 3, experience: null }
    const expectedParty = { size: 3, level: 4, difficulty: "high" }
    const inherited = { ...planned, players: 3, level: 4 }
    const setPlan = (update: object) => CampaignModel.updateOne({ _id: world.id }, update)
    const listed = async (id: string) => (await listMyCampaigns(U.gm)).find((row) => row.id === id)!
    const sources = () => read(api("sources")) as Promise<CopySourceDto[]>

    it("aparecem na leitura, com o grupo esperado, inclusive na que já estava guardada", async () => {
        await setPlan({ $set: { expectedParty, format: "one_shot", defaults: planned } })
        const base = await copy(request(adventure()))
        expect(await listed(base)).toMatchObject({ kind: "adventure", format: "one_shot", defaults: inherited })
        expect((await sources()).find((row) => row.id === base)).toMatchObject({ kind: "adventure", format: "one_shot" })
        // A campanha de origem continua mostrando o previsto dela.
        expect(await listed(world.id)).toMatchObject({ format: "one_shot", defaults: planned })
    })

    it("sem formato gravado, ele continua ausente: uma sessão prevista não faz uma one-shot", async () => {
        const base = await copy(request(adventure()))
        await CampaignModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(base) }, { $unset: { format: 1 }, $set: { defaults: planned } })
        const row = await listed(base)
        expect(row).not.toHaveProperty("format")
        expect(row).not.toHaveProperty("defaults")
        expect((await sources()).find((found) => found.id === base)!.format).toBeNull()
        const again = await copy(request(adventure("De novo"), { sourceId: base }))
        expect(await listed(again)).not.toHaveProperty("format")
    })

    it("a mesa nova herda o que o pedido não diz, e o que ele diz vence", async () => {
        await setPlan({ $set: { expectedParty, format: "one_shot", defaults: planned } })
        const base = await copy(request(adventure()))
        const same = await ask({ ...(await checked({ sourceId: base })) })
        expect(same.target).toMatchObject({ kind: "campaign", format: "one_shot" })
        await settle()
        expect(await listed((await status(same.id)).target.id)).toMatchObject({ format: "one_shot", defaults: inherited })

        const other = await checked({ sourceId: base }, "Longa")
        const id = await copy({ ...other, target: { ...campaign("Longa"), format: "campaign", defaults: { ...planned, players: 6 } } })
        expect(await listed(id)).toMatchObject({ format: "campaign", defaults: { ...planned, players: 6 } })
        // A aventura guardada não muda.
        expect(await listed(base)).toMatchObject({ format: "one_shot", defaults: inherited })
    })

    it.each([
        ["one-shot: a prevista, mesmo com outra no ritmo do plano", "one_shot", 300, 240, 300],
        ["one-shot: a do ritmo do plano, sem uma prevista", "one_shot", null, 240, 240],
        ["convencional: a do ritmo do plano, mesmo com outra prevista", "campaign", 300, 240, 240],
        ["convencional: “Não sei” no ritmo também vence a prevista", "campaign", 300, null, null],
    ] as const)("a leitura, o assistente e a mesa nova usam a mesma duração. %s", async (_name, format, minutes, paced, expected) => {
        await setPlan({ $set: { format, defaults: { ...planned, minutes } } })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { pacing: { minutes: paced, pace: "slow" } } })
        const base = await copy(request(adventure()))
        const defaults = { ...planned, minutes: expected }
        expect((await listed(base)).defaults).toEqual(defaults)
        expect((await content(base)).minutes).toBe(expected)
        // Sem o previsto no pedido, e com o que o assistente preenche.
        for (const [name, over] of [["Sem dizer", {}], ["Pelo assistente", { format, defaults }]] as const) {
            const id = await copy({ ...(await checked({ sourceId: base }, name)), target: { ...campaign(name), ...over } })
            expect((await listed(id)).defaults, name).toEqual(defaults)
            expect((await planOf(id)).pacing, name).toMatchObject({ minutes: expected, pace: "slow" })
        }
        // O ritmo da aventura guardada continua o dela.
        expect((await planOf(base)).pacing).toMatchObject({ minutes: paced })
    })

    it("sem formato gravado, o assistente parte da duração do ritmo do plano, como antes", async () => {
        await setPlan({ $set: { defaults: planned } })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { pacing: { minutes: 240, pace: "slow" } } })
        const base = await copy(request(adventure()))
        await CampaignModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(base) }, { $unset: { format: 1 } })
        expect(await content(base)).toMatchObject({ format: null, minutes: 240, defaults: { minutes: 300 } })
    })
})

describe("caminhos de duração", () => {
    it("vão com as cenas e as travas, sem a escolha do primeiro grupo e sem parecer que o roteiro mudou", async () => {
        const id = await copy(await checked())
        const saved = (await sessionRoutes().findOne({ campaignId: id }))!
        const { nodes } = await planOf(id)
        const hall = nodes.find((node) => node.title === "Salão")!
        const duke = await titled(id, "Duque Varn")
        expect(saved).toMatchObject({ _id: nodes.find((node) => node.title === "Noite 1")!.id, applied: null, routes: { essential: { target: 120, scenes: [{ id: hall.id, mode: "condense", minutes: 20, how: "Vá direto ao duque.", transition: "A porta se abre.", locked: true }] } } })
        const [extra] = saved.routes.extended.extras
        const scene = (await Scenes.findOne({ campaignId: id }).lean())!
        expect(extra).toMatchObject({ title: "Jardim", text: "Rosas negras.", minutes: 15, after: hall.id, involved: [String(duke._id)], sceneId: String(scene._id), locked: true })
        expect(extra!.id).not.toBe(hero.extra)
        const script = (await sessionBlocks().find({ campaignId: id }).toArray()).map((row) => ({ id: row._id, sceneId: row.sceneId, order: row.order, content: row.content, locked: row.locked, removed: row.removed }))
        expect(saved.routes.essential.scenes[0]!.print).toBe(scenePrint({ id: hall.id, title: hall.title, summary: hall.summary, involved: [] }, script))
    })

    it("a cena que o Estendido já pôs no plano continua sendo só dele", async () => {
        await sessionRoutes().updateOne({ _id: P("Noite 1") }, { $set: { added: [P("Salão")] } })
        const id = await copy(await checked())
        const saved = (await sessionRoutes().findOne({ campaignId: id }))!
        expect(saved.added).toEqual([(await planOf(id)).nodes.find((node) => node.title === "Salão")!.id])
    })

    it("a que entrou no plano e o mestre tirou depois não volta como proposta", async () => {
        await sessionRoutes().updateOne({ _id: P("Noite 1") }, { $set: { added: [hero.extra] } })
        const id = await copy(await checked())
        const saved = (await sessionRoutes().findOne({ campaignId: id }))!
        expect([saved.added, saved.routes.extended.extras]).toEqual([[], []])
    })

    it("a que entrou depois da versão original volta a ser a proposta que era", async () => {
        await sessionRoutes().updateOne({ _id: P("Noite 1") }, { $set: { added: [hero.extra] } })
        const { nodes } = await planOf(world.id)
        await CampaignPlans.updateOne({ campaignId: world.id }, { $push: { nodes: { ...nodes.find((node) => node.id === P("Salão"))!, id: hero.extra, title: "Jardim", order: 1 } } })
        const id = await copy(await checked({ version: "original" }))
        const saved = (await sessionRoutes().findOne({ campaignId: id }))!
        expect(saved.added).toEqual([])
        expect(saved.routes.extended.extras).toMatchObject([{ title: "Jardim" }])
    })
})

describe("personagens preparados", () => {
    it("chegam inteiros, com a vaga livre e ocultos até o mestre mostrar", async () => {
        const id = await copy(await checked())
        const rows = await Pregens.find({ campaignId: id }).lean()
        expect(rows).toHaveLength(1)
        const [mira] = rows
        expect(mira!.sheet.name).toBe("Mira")
        expect(mira).toMatchObject({ available: false, conditions: [], brief: { public: { hook: "Procura o irmão." }, holder: { secrets: "É filha do duque." } } })
        for (const field of ["claimedBy", "characterId", "claimedAt", "sourceSheetId"] as const) expect(mira![field], field).toBeUndefined()
        expect(mira!.brief!.master!.ties).toBe(`Ligada a [Varn](#diario:${(await titled(id, "Duque Varn"))._id}).`)
        expect(mira!.portraitKey).toMatch(new RegExp(`^campaigns/${id}/`))
        expect(storage.copyFile.mock.calls).toContainEqual([hero.portrait, mira!.portraitKey])
        // A ficha da origem continua com quem a escolheu.
        expect(await Pregens.findById(hero.template).lean()).toMatchObject({ claimedBy: world.a, available: true })
    })

    it("o mestre deixa de fora o que não quer", async () => {
        const id = await copy(await checked({ selection: { ...request(adventure()).selection, without: [hero.template] } }))
        expect(await Pregens.countDocuments({ campaignId: id })).toBe(0)
    })

    it("o que foi criado depois da primeira partida vem desmarcado", async () => {
        const late = ((await read(pregens("", "POST", { operation: op(), sheet: { name: "Tardia" } }))) as { _id: string })._id
        await Pregens.collection.updateOne({ _id: new mongoose.Types.ObjectId(late) }, { $set: { createdAt: new Date(Date.now() + 60_000) } })
        const { items } = await content(world.id)
        const born = new Map(items.map((item) => [item.id, item.born]))
        expect([born.get(late), born.get(hero.template)]).toEqual([true, false])
    })

    it("na aventura dá para abrir e editar, mas não oferecer a jogadores", async () => {
        const base = await copy(request(adventure()))
        const [mira] = (await read(pregens("", "GET", undefined, { campaign: base }))) as { _id: string; revision: number }[]
        expect(mira).toBeTruthy()
        await read(pregens("", "POST", { operation: op(), sheet: { name: "Outra" } }, { campaign: base }))
        expect((await pregens(`${mira!._id}/available`, "PATCH", { available: true }, { campaign: base, rev: mira!.revision })).status).toBe(409)
        expect([403, 404]).toContain((await pregens("", "GET", undefined, { campaign: base, as: U.A })).status)
    })
})

describe("textos do primeiro grupo", () => {
    const mention = () => JournalEntries.updateOne({ _id: s.duke }, { $set: { "draft.body": "Deve um favor a HEROI-DO-GRUPO." } })

    it("aparecem com o trecho e só mudam como o mestre decidiu", async () => {
        await mention()
        const { texts } = await preview(replay())
        const row = texts.find((item) => item.reason === "name")!
        expect(row).toMatchObject({ area: "entry", title: "Duque Varn", name: "HEROI-DO-GRUPO" })
        expect(row.excerpt).toContain("Deve um favor")
        const kept = await copy(replay({ review: decide(texts) }, "Mantém"))
        expect((await titled(kept, "Duque Varn")).draft.body).toContain("HEROI-DO-GRUPO")
        const bare = await copy(replay({ review: decide(texts, (item) => (item.key === row.key ? "omit" : "keep")) }, "Sem o texto"))
        expect(text(await dump(bare))).not.toContain("HEROI-DO-GRUPO")
        // A origem não muda.
        expect((await JournalEntries.findById(s.duke).lean())!.draft.body).toContain("HEROI-DO-GRUPO")
    })

    it("o que mudou na origem depois da revisão para a cópia antes de publicar, e ela segue com a nova decisão", async () => {
        await mention()
        await JournalEntries.updateOne({ _id: s.item }, { $set: { "draft.body": "Roubado por HEROI-DO-GRUPO." } })
        const { texts } = await preview(replay())
        const cane = texts.find((row) => row.title === "Cetro")!
        await JournalEntries.updateOne({ _id: s.duke }, { $set: { "draft.body": "Traiu HEROI-DO-GRUPO ontem." } })
        const { id, target } = await ask(replay({ review: decide(texts, (row) => (row.key === cane.key ? "omit" : "keep")) }))
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        expect(await dump(target.id)).toEqual({})

        const pending = (await read(api(`copies/${id}/texts`))) as PendingTextsDto
        expect(pending).toMatchObject({ moreTexts: 0, texts: [{ title: "Duque Varn", excerpt: "Traiu HEROI-DO-GRUPO ontem." }] })
        expect([403, 404]).toContain((await api(`copies/${id}/texts`, "GET", undefined, { as: U.A })).status)
        // Sem a decisão, para de novo.
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })

        await read(api(`copies/${id}/retry`, "POST", { review: decide(pending.texts) }))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", target: { id: target.id } })
        expect((await titled(target.id, "Duque Varn")).draft.body).toBe("Traiu HEROI-DO-GRUPO ontem.")
        // A decisão que continuava valendo não se perdeu.
        expect((await titled(target.id, "Cetro")).draft.body).toBe("")
        expect(await CampaignModel.countDocuments({ copiedFrom: world.id })).toBe(1)
    })

    describe("usar o de antes do jogo", () => {
        const HOUR = 3600_000
        const base = Date.now() + HOUR
        const at = (hours: number) => new Date(base + hours * HOUR)
        /** Duas sessões: o Diário mudou antes da primeira, entre elas e depois da segunda. */
        const twoSessions = async () => {
            const { draft } = (await JournalEntries.findById(s.duke).lean())!
            const past = (version: number, body: string, hours: number) => ({ campaignId: world.id, entryId: s.duke, version, snapshot: { ...draft, kind: "npc", body }, visibility: { mode: "party", memberIds: [] }, publishedBy: U.gm, publishedAt: at(hours) })
            await JournalVersions.create([past(1, "Senhor da ponte.", 0), past(2, "Fugiu com o cetro.", 2)] as never)
            await JournalEntries.collection.updateOne({ _id: new mongoose.Types.ObjectId(s.duke) }, { $set: { "draft.body": "Fugiu e voltou ferido.", updatedAt: at(4) } })
            await plays().updateOne({ _id: s.played }, { $set: { startedAt: at(1).getTime() } })
            await plays().insertOne({ ...(await plays().findOne({ _id: s.played }))!, _id: randomUUID(), startedAt: at(3).getTime() })
        }
        const before = async () => {
            const { texts } = await preview(replay())
            const row = texts.find((item) => item.title === "Duque Varn" && item.field === "Texto")!
            expect(row).toMatchObject({ excerpt: "Fugiu e voltou ferido.", before: "Senhor da ponte." })
            return decide(texts, (item) => (item.key === row.key ? "before" : "keep"))
        }

        it("vai o que o mestre viu", async () => {
            await twoSessions()
            const id = await copy(replay({ review: await before() }))
            expect((await titled(id, "Duque Varn")).draft.body).toBe("Senhor da ponte.")
        })

        it("se só o de antes mudou, a cópia para e pergunta de novo", async () => {
            await twoSessions()
            const review = await before()
            await plays().deleteOne({ _id: s.played })
            expect((await JournalEntries.findById(s.duke).lean())!.draft.body).toBe("Fugiu e voltou ferido.")
            const { id, target } = await ask(replay({ review }))
            await settle()
            expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
            expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
            expect(await dump(target.id)).toEqual({})

            const { texts } = (await read(api(`copies/${id}/texts`))) as PendingTextsDto
            expect(texts).toMatchObject([{ title: "Duque Varn", before: "Fugiu com o cetro." }])
            await read(api(`copies/${id}/retry`, "POST", { review: decide(texts, () => "omit") }))
            await settle()
            expect(await status(id)).toMatchObject({ state: "ready", target: { id: target.id } })
            expect((await titled(target.id, "Duque Varn")).draft.body).toBe("")
        })

        it("se não há mais um de antes, a troca também não some em silêncio", async () => {
            await twoSessions()
            const review = await before()
            await plays().deleteMany({ campaignId: world.id })
            const { id, target } = await ask(replay({ review }))
            await settle()
            expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
            expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
            const { texts } = (await read(api(`copies/${id}/texts`))) as PendingTextsDto
            expect(texts).toMatchObject([{ title: "Duque Varn", excerpt: "Fugiu e voltou ferido.", before: null }])
            await read(api(`copies/${id}/retry`, "POST", { review: decide(texts) }))
            await settle()
            expect((await status(id)).state).toBe("ready")
        })
    })

    it("uma menção que surge depois da prévia, sem decisão, também para a cópia", async () => {
        const body = await checked()
        await mention()
        const { id, target } = await ask(body)
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
    })

    it("passar pela biblioteca não esconde os textos: a próxima campanha ainda pede a revisão deles", async () => {
        await mention()
        // Sem nome nenhum: só a comparação com o plano original, que a aventura não leva, diz que isto veio do jogo.
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Salão") }, { $set: { "nodes.$.summary": "O salão queimou." } })
        const before = (await preview(replay())).texts
        expect(before).toContainEqual(expect.objectContaining({ title: "Salão", reason: "play", excerpt: "O salão queimou." }))
        const base = await copy(request(adventure()))
        const { texts } = await preview(replay({ sourceId: base }))
        const shape = (rows: readonly CopyTextDto[]) => rows.map(({ title, field, reason, name, excerpt }) => text([title, field, reason, name, excerpt])).sort()
        expect(texts.map((row) => row.name)).toContain("HEROI-DO-GRUPO")
        expect(shape(texts)).toEqual(shape(before))
        // Os nomes ficam no servidor.
        expect(text(await content(base))).not.toContain("HEROI-DO-GRUPO")

        const next = await copy(replay({ sourceId: base, review: decide(texts, () => "omit") }))
        expect(text(await dump(next))).not.toContain("HEROI-DO-GRUPO")
        // O que o mestre tirou não é apontado outra vez.
        expect((await preview(replay({ sourceId: next }))).texts).toEqual([])
    })

    describe("numa aventura guardada antes desta mudança", () => {
        const shape = (rows: readonly CopyTextDto[]) => rows.map(({ title, field, reason, name, excerpt }) => text([title, field, reason, name, excerpt])).sort()
        const burn = (summary: string) => CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Salão") }, { $set: { "nodes.$.summary": summary } })
        /** Como as cópias de antes deixavam: sem as marcas do grupo e sem dizer que as conferiram. */
        const age = async (id: string) => {
            await copyGroups().deleteOne({ _id: id })
            await copies().updateMany({ targetId: id }, { $unset: { traced: 1, group: 1, from: 1 }, $set: { finishedAt: Date.now() + 60_000 } })
            await CampaignModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { copiedVersion: 1, format: 1, defaults: 1, expectedParty: 1 } })
            return id
        }
        const old = async (body: CopyRequest = request(adventure())) => age(await copy(body))

        it("os nomes e o que mudou com o jogo voltam da campanha de origem, sem tocar na aventura", async () => {
            await mention()
            await burn("O salão queimou.")
            const direct = (await preview(replay())).texts
            const base = await old()
            const before = await dump(base)
            const { texts } = await preview(replay({ sourceId: base }))
            expect(texts).toContainEqual(expect.objectContaining({ title: "Duque Varn", reason: "name", name: "HEROI-DO-GRUPO" }))
            expect(texts).toContainEqual(expect.objectContaining({ title: "Salão", reason: "play", excerpt: "O salão queimou." }))
            // O mesmo que jogar de novo direto da campanha, nem mais nem menos.
            expect(shape(texts)).toEqual(shape(direct))

            // Sem a decisão, para antes de publicar.
            const { id, target } = await ask(replay({ sourceId: base }))
            await settle()
            expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
            expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
            await read(api(`copies/${id}/retry`, "POST", { review: decide(texts, () => "omit") }))
            await settle()
            expect((await status(id)).state).toBe("ready")
            expect(text(await dump(target.id))).not.toMatch(/HEROI-DO-GRUPO|queimou/)
            expect(await dump(base)).toEqual(before)
            expect(await copyGroups().findOne({ _id: base })).toBeNull()
        })

        it("o que não bate mais com a origem pede revisão, porque não há como conferir", async () => {
            await burn("O salão queimou.")
            const base = await old()
            await burn("O salão do duque.")
            const { texts } = await preview(replay({ sourceId: base }))
            expect(texts.filter((row) => row.reason === "unknown")).toMatchObject([{ title: "Salão", field: "Resumo", excerpt: "O salão queimou.", name: null }])
        })

        it("sem acesso à campanha de origem, todo texto que veio dela pede revisão", async () => {
            const base = await old()
            await CampaignModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(world.id) }, { $set: { ownerId: U.A } })
            const { texts } = await preview(replay({ sourceId: base }))
            for (const title of ["Duque Varn", "Salão", "Regras da casa"]) expect(texts).toContainEqual(expect.objectContaining({ title, reason: "unknown" }))
            const id = await copy(replay({ sourceId: base, review: decide(texts) }))
            // O que ele levou sem poder conferir continua marcado para a próxima.
            expect(shape((await preview(replay({ sourceId: id }))).texts)).toEqual(shape(texts))
        })

        it("o que foi jogado só depois de guardar não a alcança", async () => {
            const base = await old()
            await plays().updateMany({ campaignId: world.id }, { $set: { startedAt: Date.now() + 3600_000 } })
            await burn("O salão queimou.")
            expect((await preview(replay({ sourceId: base }))).texts.filter((row) => row.reason !== "name")).toEqual([])
        })

        describe("quando a data do primeiro jogo não prova o que é de antes", () => {
            const HOUR = 3600_000
            const now = Date.now()
            const ago = (hours: number) => new Date(now - hours * HOUR)
            const history = caller("history", historyRoute as unknown as Handler)
            const SEALED = "O grupo selou a passagem."
            /** O registro como ele ficou, com o que foi trocado e quando cada texto tinha sido salvo. */
            const write = async (body: string, saved: Date, past: [body: string, saved: Date][] = [], created = ago(9)) => {
                const { draft } = (await JournalEntries.findById(s.duke).lean())!
                await JournalVersions.deleteMany({ entryId: s.duke })
                await JournalVersions.create(past.map(([old, at], i) => ({ campaignId: world.id, entryId: s.duke, version: i + 1, snapshot: { ...draft, kind: "npc", body: old }, visibility: { mode: "party", memberIds: [] }, publishedBy: U.gm, publishedAt: at })) as never)
                await JournalEntries.collection.updateOne({ _id: new mongoose.Types.ObjectId(s.duke) }, { $set: { "draft.body": body, createdAt: created, updatedAt: saved } })
            }
            const post = (path: string, body: object, operation = op()) => read(history(path, "POST", body, { operation }))
            /** Duas sessões aprovadas pela reconstrução do histórico, há 6 e há 2 horas. */
            const importTwo = async () => {
                await plays().deleteMany({ campaignId: world.id })
                const ids = [randomUUID(), randomUUID()]
                await historyItems().insertMany(ids.map((_id, i) => ({ _id, campaignId: world.id, pos: i, updatedAt: 1, kind: "session" as const, fingerprint: _id, status: "pending" as const, certainty: "certain" as never, machine: { ...EMPTY_CONTENT, title: `Sessão ${i + 1}`, text: "Resumo.", order: i, at: ago(6 - 4 * i).getTime(), when: { precision: "day", text: "" } as never }, edit: null, sources: [], target: null, options: [], chosen: false, choice: null, alerts: [], update: null, applied: null, revision: 1 })))
                await post("approve", { items: ids.map((id) => ({ id, revision: 1 })), seen: { plan: 4, state: 0 } })
                expect((await plays().find({ campaignId: world.id }).sort({ startedAt: 1 }).toArray()).map((play) => play.startedAt)).toEqual([ago(6).getTime(), ago(2).getTime()])
                return ids
            }
            const withdraw = async (id: string) => {
                await post("withdraw", { item: { id, revision: (await historyItems().findOne({ _id: id }))!.revision } })
                expect(await plays().findOne({ _id: id })).toBeNull()
            }
            const body = (texts: readonly CopyTextDto[]) => texts.filter((row) => row.title === "Duque Varn" && row.field === "Texto")

            it("a primeira sessão foi retirada: o que veio dela não passa por texto de antes, e a cópia espera o mestre", async () => {
                const [first] = await importTwo()
                await write(SEALED, ago(4), [["A passagem está aberta.", ago(8)]])
                const base = await old()
                const saved = await dump(base)
                await write("A passagem foi reaberta.", ago(1), [["A passagem está aberta.", ago(8)], [SEALED, ago(4)]])
                await withdraw(first!)

                const { texts } = await preview(replay({ sourceId: base }))
                expect(body(texts)).toMatchObject([{ reason: "unknown", excerpt: SEALED, name: null }])
                const rest = decide(texts.filter((row) => !body(texts).includes(row)))
                const { id, target } = await ask(replay({ sourceId: base, review: rest }))
                await settle()
                expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
                expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
                const pending = ((await read(api(`copies/${id}/texts`))) as PendingTextsDto).texts
                expect(pending).toMatchObject([{ title: "Duque Varn", excerpt: SEALED }])
                await read(api(`copies/${id}/retry`, "POST", { review: decide(pending, () => "omit") }))
                await settle()
                expect((await status(id)).state).toBe("ready")
                expect(text(await dump(target.id))).not.toContain(SEALED)
                expect(await dump(base)).toEqual(saved)
            })

            it("procurar uma retirada não percorre a auditoria do site", async () => {
                const row = (documentId: string, collectionName: string, depois: object) => ({ action: "ATUALIZAR", collectionName, documentId, details: { depois } })
                await AuditLog.insertMany([
                    ...Array.from({ length: 50 }, (_, i) => row(world.id, i % 2 ? "HistoricoCampanha" : "PlanoCampanha", { action: i % 2 ? "aprovar" : "retirar", kind: "session" })),
                    row(world.id, "HistoricoCampanha", { action: "retirar", kind: "event" }),
                    row(world.other, "HistoricoCampanha", { action: "retirar", kind: "session" }),
                ])
                const cost = async (id: string) => {
                    const { executionStats, queryPlanner } = await AuditLog.collection.find(withdrawnSessionOf(id)).explain("executionStats") as { executionStats: { totalDocsExamined: number; nReturned: number }; queryPlanner: { winningPlan: object } }
                    expect(text(queryPlanner.winningPlan)).toContain("campaign_session_withdrawn")
                    return [executionStats.totalDocsExamined, executionStats.nReturned]
                }
                expect(await cost(world.id)).toEqual([0, 0])
                expect(await cost(world.other)).toEqual([1, 1])
            })

            it("vale também para o texto que não mudou mais e quando todas as sessões saíram", async () => {
                const ids = await importTwo()
                await write(SEALED, ago(4), [["A passagem está aberta.", ago(8)]])
                const base = await old()
                await withdraw(ids[0]!)
                expect(body((await preview(replay({ sourceId: base }))).texts)).toMatchObject([{ reason: "unknown" }])
                await withdraw(ids[1]!)
                expect(body((await preview(replay({ sourceId: base }))).texts)).toMatchObject([{ reason: "unknown" }])
            })

            it("a retirada depois da prévia para a cópia", async () => {
                const [first] = await importTwo()
                await write("A passagem está aberta.", ago(8))
                const base = await old()
                const body = await checked({ sourceId: base })
                await withdraw(first!)
                const { id, target } = await ask(body)
                await settle()
                expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "review" } })
                expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
            })

            it("sem retirada, só vale como prova o que foi salvo antes da primeira partida", async () => {
                await importTwo()
                await write("A passagem está aberta.", ago(8))
                const early = await old()
                await write(SEALED, ago(4), [], ago(4))
                const late = await old(request(adventure("Guardada depois")))
                await write("A passagem foi reaberta.", ago(1), [["A passagem está aberta.", ago(8)], [SEALED, ago(4)]])
                expect(body((await preview(replay({ sourceId: early }))).texts)).toEqual([])
                // O registro nasceu durante o jogo: o texto mais antigo dele não é de antes.
                await write("A passagem foi reaberta.", ago(1), [[SEALED, ago(4)]], ago(4))
                expect(body((await preview(replay({ sourceId: late }))).texts)).toMatchObject([{ reason: "unknown", excerpt: SEALED }])
            })

            it("uma sessão importada com data só estimada também não prova o que veio antes dela", async () => {
                const [first] = await importTwo()
                await write("A passagem está aberta.", ago(8))
                const base = await old()
                expect(body((await preview(replay({ sourceId: base }))).texts)).toEqual([])
                await plays().updateOne({ _id: first! }, { $set: { when: { precision: "approximate", text: "no verão" } } })
                expect(body((await preview(replay({ sourceId: base }))).texts)).toMatchObject([{ reason: "unknown" }])
            })

            it("o roteiro guardado quando a primeira partida começa prova o que era de antes; o de uma registrada depois, não", async () => {
                const base = await old()
                const rows = await sessionBlocks().find({ campaignId: world.id }).toArray()
                const start = (await plays().findOne({ campaignId: world.id }))!.startedAt
                await sessionVersions().deleteMany({ campaignId: world.id })
                await sessionVersions().insertOne({ _id: randomUUID(), campaignId: world.id, sessionId: P("Noite 1"), version: 1, kind: "play", name: "", scenes: [{ id: P("Salão"), title: "Salão", summary: "", involved: [] }], blocks: rows.map(({ _id: id, sessionId, sceneId, order, content, trace, alerts, edited, locked, removed }) => ({ id, sessionId, sceneId, order, content, trace, alerts, edited, locked, removed })), createdAt: start + 5 } as never)
                await plays().updateOne({ _id: s.played }, { $set: { sessionId: P("Noite 1"), versions: [{ version: 1, at: start, summary: "" }] } })
                await sessionBlocks().updateOne({ _id: s.guide }, { $set: { "content.title": "Duque queimado" } })
                const guide = async () => (await preview(replay({ sourceId: base }))).texts.filter((row) => row.area === "script" && row.excerpt === "Duque")
                expect(await guide()).toEqual([])
                await plays().updateOne({ _id: s.played }, { $set: { origin: "manual" } })
                expect(await guide()).toMatchObject([{ reason: "unknown" }])
            })

            it("um plano original guardado com o jogo já em andamento também não prova nada", async () => {
                const base = await old()
                await burn("O salão queimou.")
                const hall = async () => (await preview(replay({ sourceId: base }))).texts.filter((row) => row.title === "Salão" && row.field === "Resumo")
                const start = (await plays().findOne({ campaignId: world.id }))!.startedAt
                await CampaignPlanVersions.collection.updateOne({ campaignId: world.id }, { $set: { createdAt: new Date(start - HOUR) } })
                expect(await hall()).toEqual([])
                await CampaignPlanVersions.collection.updateOne({ campaignId: world.id }, { $set: { createdAt: new Date(start + HOUR) } })
                expect(await hall()).toMatchObject([{ reason: "unknown", excerpt: "O salão do duque." }])
            })
        })

        it("atravessa duas cópias antigas, e o que nasce delas já guarda as marcas", async () => {
            await mention()
            await burn("O salão queimou.")
            const direct = shape((await preview(replay())).texts)
            const campaignId = await old(request(campaign("Segunda mesa"), { sourceId: await old() }))
            expect(shape((await preview(replay({ sourceId: campaignId }))).texts)).toEqual(direct)
            const saved = await copy(request(adventure("Guardada agora"), { sourceId: campaignId }))
            expect((await copyGroups().findOne({ _id: saved }))!.names).toEqual(["HEROI-DO-GRUPO"])
            expect(shape((await preview(replay({ sourceId: saved }))).texts)).toEqual(direct)
        })
    })

    it("guardar uma aventura não pede revisão", async () => {
        await mention()
        expect((await preview(request(adventure()))).texts).toEqual([])
        const { id } = await ask(request(adventure()))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", failure: null })
    })
})

describe("arquivos que não existem mais", () => {
    const thumb = () => `campaigns/${world.id}/maps/t`
    const image = () => `campaigns/${world.id}/maps/a`
    const lose = (...keys: string[]) => {
        storage.copyFile.mockImplementation(async (from: string) => {
            if (keys.includes(from)) throw gone()
        })
        storage.headFile.mockImplementation(async (key: string) => {
            if (keys.includes(key)) throw gone()
            return {}
        })
    }
    const files = (body: object) => read(api("files", "POST", body)) as Promise<CopyFilesDto>
    /** "Continuar sem estes", com os que o mestre está vendo. */
    const goOn = async (id: string) => read(api(`copies/${id}/retry`, "POST", { accepted: (await status(id)).missing.map((file) => file.id) }))

    it("a conferência diz quais são, sem mostrar a chave, e o armazenamento fora não prende ninguém", async () => {
        lose(thumb(), hero.portrait)
        const found = await files(replay())
        expect(found.unknown).toBe(false)
        expect(found.missing.map((row) => row.kind).sort()).toEqual(["map-thumbnail", "pregen-portrait"])
        expect(text(found)).not.toContain("campaigns/")
        storage.headFile.mockRejectedValue(new Error("fora"))
        expect(await files(replay())).toMatchObject({ missing: [], unknown: true })
    })

    it("para, diz o que falta e segue sem eles no mesmo destino, sem recopiar nem deixar vínculo quebrado", async () => {
        lose(image())
        const { id, target } = await ask(await checked())
        await settle()
        const stopped = await status(id)
        expect(stopped).toMatchObject({ state: "failed", failure: { code: "missing" }, missing: [{ kind: "map", title: "Cripta" }] })
        expect(storage.deleteFile).not.toHaveBeenCalled()
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        const arrived = storage.copyFile.mock.calls.flatMap(([from]) => (from === image() ? [] : [from as string]))
        storage.copyFile.mockClear()
        await goOn(id)
        await settle()
        const done = await status(id)
        expect(done).toMatchObject({ state: "ready", target: { id: target.id }, without: [{ kind: "map" }], missing: [] })
        expect(done.unplaced).toBeGreaterThan(0)
        expect(storage.copyFile.mock.calls.filter(([from]) => arrived.includes(from as string))).toEqual([])
        expect(await Maps.countDocuments({ campaignId: target.id })).toBe(0)
        expect((await planOf(target.id)).nodes.find((node) => node.title === "Salão")!.sceneId).toBeNull()
        expect((await sessionRoutes().findOne({ campaignId: target.id }))!.routes.extended.extras[0]!.sceneId).toBeNull()
        expect(await CampaignModel.countDocuments({ copiedFrom: world.id })).toBe(1)
        expect(await copyPieces().countDocuments({ copyId: id })).toBe(0)
    })

    it("tentar de novo com o arquivo de volta leva tudo", async () => {
        lose(image())
        const { id, target } = await ask(await checked())
        await settle()
        lose()
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", without: [], missing: [] })
        expect(await Maps.countDocuments({ campaignId: target.id })).toBe(1)
    })

    it("sem a miniatura ou o retrato, só o acessório fica de fora", async () => {
        lose(thumb(), hero.portrait)
        const accepted = (await files(replay())).missing.map((file) => file.id)
        const { id, target } = await ask(await checked({ accepted }))
        for (let i = 0; i < 3; i++) await settle()
        expect(await status(id)).toMatchObject({ state: "ready" })
        const asset = (await MapAssets.findOne({ campaignId: target.id }).lean())!
        expect(asset.thumbnailKey).toBe(asset.storageKey)
        const [mira] = await Pregens.find({ campaignId: target.id }).lean()
        expect(mira!.portraitKey).toBeUndefined()
        expect(mira!.sheet.name).toBe("Mira")
    })

    it("o aceite vale só para os arquivos que o mestre viu: outro que suma depois para a cópia", async () => {
        lose(thumb())
        const accepted = (await files(replay())).missing.map((file) => file.id)
        const { id, target } = await ask(await checked({ accepted }))
        lose(thumb(), image())
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "missing" }, missing: [{ kind: "map", title: "Cripta" }] })
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        // Tentar de novo não é aceitar.
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", missing: [{ kind: "map" }] })

        await goOn(id)
        await settle()
        const done = await status(id)
        expect(done).toMatchObject({ state: "ready", target: { id: target.id } })
        expect(done.without.map((file) => file.kind).sort()).toEqual(["map", "map-thumbnail"])
    })

    it("sem a capa, a campanha nasce sem ela", async () => {
        const cover = `campaigns/${world.id}/capa`
        await CampaignModel.updateOne({ _id: world.id }, { $set: { coverKey: cover } })
        lose(cover)
        const { id, target } = await ask(await checked())
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", missing: [{ kind: "cover" }] })
        await goOn(id)
        await settle()
        expect((await CampaignModel.findById(target.id).lean())!.coverKey).toBeFalsy()
    })

    it("descartar apaga o que já tinha sido copiado", async () => {
        lose(image())
        const { id, target } = await ask(await checked())
        await settle()
        await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        expect(storage.deleteFile).toHaveBeenCalled()
        expect(await copyPieces().countDocuments({ copyId: id })).toBe(0)
        expect(await dump(target.id)).toEqual({})
    })

    it("aviso e auditoria não levam nome de item", async () => {
        lose(image())
        await ask(await checked())
        await settle()
        expect(text([publish.mock.calls, audit.mock.calls])).not.toMatch(/Cripta|Varn|Mesa de sábado|maps\/a/)
    })
})

describe("o servidor cai no meio", () => {
    const die = async (id: string) => {
        await copies().updateOne({ _id: id }, { $set: { claim: "processo que caiu", until: Date.now() + 60_000 } })
        throw new Error("o processo caiu")
    }
    const dieAt = (name: string, id: string) => vi.spyOn(mongoose.connection.collection(name), "bulkWrite").mockImplementationOnce(() => die(id) as never)
    const CRASHES: Record<"read" | "files" | "finish", (id: string) => unknown> = {
        read: (id) => dieAt("campaign_copy_docs", id),
        files: (id) => storage.copyFile.mockResolvedValueOnce(undefined).mockImplementationOnce(() => die(id)),
        finish: (id) => dieAt("campaign_copy_origins", id),
    }
    it.each(["read", "files", "finish"] as const)("na etapa %s: caminhos e personagens chegam uma vez só", async (stage) => {
        const { id, target } = await ask(await checked())
        CRASHES[stage](id)
        await settle()
        expect((await copies().findOne({ _id: id }))!).toMatchObject({ state: "running", stage })
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        await copies().updateOne({ _id: id }, { $set: { until: 0 } })
        await settle()
        expect((await status(id)).state).toBe("ready")
        expect([await Pregens.countDocuments({ campaignId: target.id }), await sessionRoutes().countDocuments({ campaignId: target.id })]).toEqual([1, 1])
        const keys = storage.copyFile.mock.calls.map(([, to]) => to as string)
        expect(new Set(keys).size).toBe(4)
    })
})

describe("quem pode", () => {
    it("só o dono, e só para uma campanha nova", async () => {
        for (const path of ["preview", "files", "copies"]) expect([403, 404]).toContain((await api(path, "POST", replay(), { as: U.A })).status)
        expect((await api("copies", "POST", request(into(world.other), { replay: true }))).status).toBe(400)
        expect(await copies().countDocuments({})).toBe(0)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(fresh)

    it("conta uma vez por operação, com o tempo e o que foi reaproveitado", async () => {
        const operation = op()
        for (let i = 0; i < 2; i++) await ask(await checked(), operation)
        await copies().updateOne({ operation }, { $set: { createdAt: Date.now() - 90_000 } })
        await settle()
        await ask(await checked(), operation)
        expect(results("adventure.replay")).toEqual({ ok: 1 })
        const [spent] = Object.values(preparation("operation_duration_seconds_sum", "adventure.replay"))
        expect(spent).toBeGreaterThanOrEqual(90)
        const items = preparation("items_total")
        expect(items["replay/taken"]).toBeGreaterThan(0)
        expect(results("adventure.start")).toEqual({ ok: 1 })
    })

    it("falhar e depois retomar sem um arquivo é um desfecho só, parcial", async () => {
        storage.copyFile.mockImplementation(async (from: string) => {
            if (from.endsWith("/maps/a")) throw gone()
        })
        const { id } = await ask(await checked())
        await settle()
        expect(results("adventure.replay")).toEqual({})
        // Vencido o prazo, o que foi copiado sai, mas a operação ainda pode ser retomada: não há desfecho.
        await settle()
        expect(await copyPieces().countDocuments({ copyId: id })).toBe(0)
        expect(results("adventure.replay")).toEqual({})
        await read(api(`copies/${id}/retry`, "POST", { accepted: (await status(id)).missing.map((file) => file.id) }))
        await settle()
        expect((await status(id)).state).toBe("ready")
        expect(results("adventure.replay")).toEqual({ partial: 1 })
    })

    it("descartar a que falhou, mesmo depois do prazo, conta a recusa uma vez", async () => {
        storage.copyFile.mockRejectedValue(gone())
        const { id } = await ask(await checked())
        for (let i = 0; i < 2; i++) await settle()
        expect(results("adventure.replay")).toEqual({})
        await read(api(`copies/${id}/cancel`, "POST"))
        for (let i = 0; i < 2; i++) await settle()
        expect(results("adventure.replay")).toEqual({ refused: 1 })
    })

    it("descartar conta uma vez, e as outras cópias não entram aqui", async () => {
        const { id } = await ask(await checked())
        for (let i = 0; i < 2; i++) await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        expect(results("adventure.replay")).toEqual({ cancelled: 1 })
        await copy(request(campaign("Comum")))
        expect(results("adventure.replay")).toEqual({ cancelled: 1 })
    })
})
