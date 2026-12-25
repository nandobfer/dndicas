import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import type { ImprovisationContent, ImprovisedRecord } from "@/features/campaigns/improvisation/schema"
import type { ImprovisationDto, ImprovisationPreviewDto, ImprovisationsDto } from "@/features/campaigns/improvisation/types"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { improvisations } from "@/features/campaigns/models/improvisations"
import { JournalEntries, type JournalEntryDoc } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import type { PlayDto } from "@/features/campaigns/play/dto"
import { createImprovisation, rewriteImprovisation } from "@/features/campaigns/server/improvisation/drafts"
import { incorporateImprovisation } from "@/features/campaigns/server/improvisation/incorporate"
import { improvisationsRoute } from "@/features/campaigns/server/improvisation/route"
import { loadMaster } from "@/features/campaigns/server/materials/access"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { MonsterModel } from "@/features/monsters/models/monster"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, results } from "../../telemetry/signals"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
const S = P("Descida")
const HERE = { sessionId: S, sceneId: P("Portão") }
beforeEach(async () => {
    await Promise.all([improvisations().deleteMany({}), plays().deleteMany({}), playNotes().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), Npcs.deleteMany({}), Characters.deleteMany({}), MonsterModel.collection.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Altar", "scene", "Descida"), add("Ritual", "session", "A cripta")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    await sessionBlocks().insertOne({ _id: P("runas"), campaignId: world.id, sessionId: S, sceneId: P("Portão"), order: 0, content: { ...emptyBlock("aloud"), text: "Runas brilham." }, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 })
})

const api = caller("improvisations", improvisationsRoute as unknown as Handler)
const playApi = caller("plays", playsRoute as unknown as Handler)
const master = () => loadMaster(world.id, U.gm)
const hex = () => new Types.ObjectId().toHexString()
const record = (over: Partial<ImprovisedRecord> = {}): ImprovisedRecord => ({ id: hex(), key: over.title ?? "loja", kind: "location", title: "Empório da Coruja", text: "Uma loja torta.", secret: "", stock: [], relations: [], ...over })
const content = (over: Partial<ImprovisationContent> = {}): ImprovisationContent => ({ title: "A loja", records: [], blocks: [], difficulty: null, ...over })
const block = (value: PrepContent, replaces: ImprovisationContent["blocks"][number]["replaces"] = null) => ({ id: randomUUID(), content: value, replaces })
const npcBlock = (entryId: string, title = "Bram"): PrepContent => ({ ...emptyBlock("npc", title), ref: { type: "entry", id: entryId }, objective: "Vender rápido." }) as PrepContent
const make = async (value: ImprovisationContent, place: typeof HERE | null = HERE, playId: string | null = null) => createImprovisation(await master(), { kind: "merchant", place, playId, content: value })
const get = (id: string, status = 200) => read(api(id), status) as Promise<ImprovisationDto>
const incorporate = (id: string, body: unknown = {}, rev = 1, status = 200) => read(api(`${id}/incorporate`, "POST", body, { rev }), status) as Promise<ImprovisationDto & { code: string }>
const entry = (id: string) => JournalEntries.findById(id).lean<JournalEntryDoc>()
const start = () => read(playApi("", "POST", { sessionId: S }, { operation: op() }), 201) as Promise<PlayDto>
const loadPlay = (id: string) => read(playApi(id)) as Promise<PlayDto>
const written = () => Promise.all([JournalEntries.countDocuments({ campaignId: world.id }), sessionBlocks().countDocuments({ campaignId: world.id })])

/** Loja, dono e boato ligados à cidade que já existe. */
async function shop(playId: string | null = null) {
    const city = await addEntry({ title: "Vallaki", kind: "location" })
    const place = record({ secret: "O porão leva à cripta.", stock: [{ id: randomUUID(), name: "Corda | grossa", itemId: null, price: "1 PO", quantity: 3 }], relations: [{ entryId: city.id, label: "fica em" }] })
    const owner = record({ key: "dono", kind: "npc", title: "Bram", text: "Fala rápido.", relations: [{ entryId: place.id, label: "dono de" }] })
    const rumor = record({ key: "boato", kind: "clue", title: "A luz no moinho", text: "Dizem que há luz.", secret: "É a bruxa.", relations: [{ entryId: city.id, label: "ouvido em" }] })
    return { city, place, owner, rumor, draft: await make(content({ records: [owner, place, rumor], blocks: [block(npcBlock(owner.id))] }), HERE, playId) }
}

describe("rascunho", () => {
    it("só o mestre lê e muda; nada aparece no diário, no roteiro nem para os jogadores", async () => {
        const before = await written()
        const { draft, city } = await shop()
        expect(await written()).toEqual([before[0] + 1, before[1]])
        expect(await get(draft._id)).toMatchObject({ status: "draft", canEdit: true, place: { sessionTitle: "Descida", sceneTitle: "Portão", open: true }, entries: [{ id: city.id, title: "Vallaki", kind: "location" }] })
        for (const path of ["", draft._id, `${draft._id}/preview`]) await read(api(path, "GET", undefined, { as: U.A }), 403)
        await read(api(draft._id, "GET", undefined, { as: U.admin }), 404)
        await read(api(draft._id, "GET", undefined, { campaign: world.other }), 404)
        for (const [path, method] of [[draft._id, "PATCH"], [draft._id, "DELETE"], [`${draft._id}/incorporate`, "POST"]] as const) await read(api(path, method, {}, { as: U.A, rev: 1 }), 403)
        state.realUserId = U.admin
        await read(api(draft._id), 404)
        state.realUserId = undefined
        const told = publish.mock.calls.filter(([, event]) => event === CAMPAIGN_EVENTS.improvisations)
        expect(told).toHaveLength(1)
        expect(told[0]).toEqual([[expect.stringContaining(U.gm)], CAMPAIGN_EVENTS.improvisations, { campaignId: world.id }])
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Empório|Bram|porão|bruxa|Corda/)
    })

    it("recusa o que a campanha e o catálogo não têm", async () => {
        const foreign = await JournalEntries.create({ campaignId: world.other, kind: "location", draft: { title: "Longe", body: "" }, visibility: { mode: "master", memberIds: [] }, revision: 1, createdBy: U.gm, updatedBy: U.gm, operation: op() } as never)
        for (const entryId of [hex(), String(foreign._id)]) await expect(make(content({ records: [record({ relations: [{ entryId, label: "perto de" }] })] }))).rejects.toMatchObject({ code: "INVALID_REFERENCE" })
        await expect(make(content({ records: [record({ stock: [{ id: randomUUID(), name: "Espada", itemId: hex(), price: "", quantity: 1 }] })] }))).rejects.toMatchObject({ code: "INVALID_REFERENCE" })
        await expect(make(content())).rejects.toMatchObject({ code: "INVALID_IMPROVISATION" })
        expect(await improvisations().countDocuments({})).toBe(0)
    })

    it("editar muda só os textos, com a revisão que o mestre viu; descartar encerra", async () => {
        const { draft, owner, place, rumor } = await shop()
        const texts = ({ id, title, text, secret, stock }: ImprovisedRecord) => ({ id, title, text, secret, stock })
        const edit = { title: "Outra loja", records: [texts({ ...place, title: "Empório do Corvo" }), texts(owner)], blocks: draft.content.blocks.map(({ id, content }) => ({ id, content })) }
        const saved = (await read(api(draft._id, "PATCH", edit, { rev: 1 }))) as ImprovisationDto
        expect(saved.content).toMatchObject({ title: "Outra loja", records: [{ title: "Bram", relations: [{ entryId: place.id }] }, { title: "Empório do Corvo" }] })
        expect(saved.content.records.map((row) => row.id)).not.toContain(rumor.id)
        expect(((await read(api(draft._id, "PATCH", edit, { rev: 1 }), 409)) as { code: string }).code).toBe("REVISION_CONFLICT")
        expect(await read(api(draft._id, "DELETE", undefined, { rev: 2 }))).toMatchObject({ status: "discarded", canEdit: false })
        expect((await incorporate(draft._id, {}, 3, 409)).code).toBe("IMPROVISATION_SETTLED")
        await expect(rewriteImprovisation(await master(), draft._id, 3, draft.content)).rejects.toMatchObject({ code: "IMPROVISATION_SETTLED" })
        expect(((await read(api(`?scene=${HERE.sceneId}`))) as ImprovisationsDto).items).toEqual([])
        expect(((await read(api("?status=all"))) as ImprovisationsDto).items).toHaveLength(1)
    })

    it("estima a dificuldade só quando conhece todos os participantes e níveis", async () => {
        const goblin = await MonsterModel.collection.insertOne({ name: "Goblin", status: "active", challengeRating: "1/4" } as never)
        await Characters.create({ campaignId: world.id, createdBy: U.A, memberId: world.a, operation: op(), sheet: { name: "Lia", slug: "lia", userId: U.A, level: 3 } })
        const ref = { type: "catalog", kind: "monster", id: String(goblin.insertedId) }
        const fight = (names: { name: string; ref: unknown }[]) => block({ ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: names.map((row) => ({ id: randomUUID(), count: 2, role: "", ...row })) } as PrepContent)
        const known = await get((await make(content({ blocks: [fight([{ name: "Goblin", ref }])] })))._id)
        expect(known.estimates).toMatchObject([{ xp: 100, enemies: 2, heroes: 1, unknown: [], rating: expect.any(String) }])
        const guess = await get((await make(content({ blocks: [fight([{ name: "Goblin", ref }, { name: "Coisa", ref: null }])] })))._id)
        expect(guess.estimates).toMatchObject([{ rating: null, unknown: ["Coisa"] }])
    })
})

describe("incorporar", () => {
    it("cria tudo ligado e só para o mestre, com o segredo no bloco dele", async () => {
        const { draft, city, place, owner, rumor } = await shop()
        const done = await incorporate(draft._id)
        expect(done).toMatchObject({ status: "incorporated", canEdit: false, result: { sceneId: HERE.sceneId, play: "none", entries: expect.arrayContaining([{ recordId: place.id, entryId: place.id, created: true }]) } })
        const [shopEntry, npc, clue] = await Promise.all([place, owner, rumor].map((row) => entry(row.id)))
        for (const row of [shopEntry, npc, clue]) expect(row).toMatchObject({ visibility: { mode: "master" }, publication: null, happened: false })
        expect(shopEntry!.draft.relations).toMatchObject([{ label: "fica em" }])
        expect(String(shopEntry!.draft.relations[0]!.entryId)).toBe(city.id)
        expect(shopEntry!.draft.body).toContain("| Corda \\| grossa | 1 PO | 3 |")
        expect(shopEntry!.draft.body).toContain("> [!segredo")
        expect(String(npc!.draft.relations[0]!.entryId)).toBe(place.id)
        const blocks = await sessionBlocks().find({ sceneId: HERE.sceneId, removed: false }).sort({ order: 1 }).toArray()
        // O NPC é citado pelo trecho dele; a loja e o boato, por uma nota que leva ao registro.
        expect(blocks.map((row) => [row.content.kind, row.content.title])).toEqual([["aloud", ""], ["npc", "Bram"], ["notes", "Empório da Coruja"], ["notes", "A luz no moinho"]])
        expect(JSON.stringify(blocks)).not.toContain("bruxa")
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Empório|bruxa|moinho/)
    })

    it("repetir ou pedir duas vezes ao mesmo tempo cria um conjunto só", async () => {
        const { draft } = await shop()
        const m = await master()
        const answers = await Promise.all([incorporateImprovisation(m, draft._id, 1, {}), incorporateImprovisation(m, draft._id, 1, {})])
        expect(answers[1]).toEqual(answers[0])
        const count = await written()
        expect((await incorporate(draft._id)).result).toEqual(answers[0])
        expect(await written()).toEqual(count)
        expect(await JournalEntries.countDocuments({ campaignId: world.id, "draft.title": "Bram" })).toBe(1)
    })

    it("uma falha no meio não deixa nada gravado", async () => {
        const { draft } = await shop()
        const before = await written()
        // A sessão some do plano depois do rascunho: os registros já teriam sido criados quando o roteiro é aberto.
        expect((await incorporate(draft._id, { destination: { type: "scene", sessionId: S, sceneId: randomUUID() } }, 1, 400)).code).toBe("INVALID_REFERENCE")
        expect(await written()).toEqual(before)
        expect(await get(draft._id)).toMatchObject({ status: "draft", revision: 1, result: null })
    })

    it("usa a entrada de mesmo nome; com duas, o mestre escolhe", async () => {
        const known = await addEntry({ title: "Bram", kind: "npc", body: "O velho Bram." })
        const { draft, owner, place } = await shop()
        expect(((await read(api(`${draft._id}/preview`))) as ImprovisationPreviewDto).matches.find((row) => row.recordId === owner.id)).toMatchObject({ suggested: known.id })
        const done = await incorporate(draft._id)
        expect(done.result!.entries).toContainEqual({ recordId: owner.id, entryId: known.id, created: false })
        // O cartão também passa a apontar para a entrada que já existia, sem mostrar uma referência removida.
        expect(done.content.blocks.find((row) => row.content.kind === "npc")!.content).toMatchObject({ ref: { type: "entry", id: known.id } })
        expect(done.entries.map((row) => row.id)).toContain(known.id)
        expect(JSON.stringify(done.content)).not.toContain(owner.id)
        expect((await entry(known.id))!.draft.body).toBe("O velho Bram.")
        const npc = await sessionBlocks().findOne({ sceneId: HERE.sceneId, "content.kind": "npc" })
        expect(npc!.content).toMatchObject({ ref: { type: "entry", id: known.id } })
        // A ligação que o texto trazia não se perde: fica na loja, que é o que nasceu agora.
        expect((await entry(place.id))!.draft.relations.map((row) => String(row.entryId))).toContain(known.id)

        await addEntry({ title: "Ilse", kind: "npc" })
        const second = await addEntry({ title: "Ilse", kind: "npc" })
        const ilse = record({ kind: "npc", title: "Ilse" })
        const doubt = await make(content({ records: [ilse] }))
        expect((await incorporate(doubt._id, {}, 1, 409)).code).toBe("IMPROVISATION_CHOICE")
        expect((await incorporate(doubt._id, { choices: { [ilse.id]: second.id } })).result!.entries).toEqual([{ recordId: ilse.id, entryId: second.id, created: false }])
        const wrong = await make(content({ records: [record({ kind: "npc", title: "Outra" })] }))
        await incorporate(wrong._id, { choices: { [wrong.content.records[0]!.id]: hex() } }, 1, 400)
    })

    it("cria uma cena depois da atual, ou só os registros no mundo", async () => {
        const first = await make(content({ blocks: [block(emptyBlock("development", "A corrida"))] }))
        const { result } = await incorporate(first._id, { destination: { type: "new-scene", sessionId: S, title: "Beco" } })
        const doc = await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>()
        const scenes = doc!.nodes.filter((node) => node.kind === "scene" && node.parentId === S).sort((a, b) => a.order - b.order)
        expect(scenes.map((node) => node.title)).toEqual(["Portão", "Beco", "Altar"])
        expect(await sessionBlocks().countDocuments({ sceneId: result!.sceneId! })).toBe(1)

        const before = await sessionBlocks().countDocuments({})
        const world2 = await make(content({ records: [record()] }), null)
        expect((await incorporate(world2._id)).result).toMatchObject({ destination: { type: "world" }, sceneId: null })
        expect(await sessionBlocks().countDocuments({})).toBe(before)
        const nowhere = await make(content({ blocks: [block(emptyBlock("notes", "Nota"))] }), null)
        expect((await incorporate(nowhere._id, {}, 1, 400)).code).toBe("IMPROVISATION_DESTINATION")
    })

    it("só no mundo, recusa perder o que foi escrito sobre quem já existe; numa cena, tudo fica na nota", async () => {
        const known = await addEntry({ title: "Empório da Coruja", kind: "location", body: "Fechado." })
        const place = record({ secret: "O porão leva à cripta.", stock: [{ id: randomUUID(), name: "Corda", itemId: null, price: "1 PO", quantity: 3 }] })
        const draft = await make(content({ records: [place] }), null)
        const before = await written()
        const refused = await incorporate(draft._id, { destination: { type: "world" }, choices: { [place.id]: known.id } }, 1, 400)
        expect(refused.code).toBe("IMPROVISATION_LOSES_TEXT")
        expect(await written()).toEqual(before)
        expect(await get(draft._id)).toMatchObject({ status: "draft", revision: 1 })
        await incorporate(draft._id, { destination: { type: "scene", ...HERE }, choices: { [place.id]: known.id } })
        const note = await sessionBlocks().findOne({ sceneId: HERE.sceneId, "content.kind": "notes" })
        for (const text of ["Uma loja torta.", "| Corda | 1 PO | 3 |", "O porão leva à cripta."]) expect((note!.content as { text: string }).text).toContain(text)

        // Como registro novo, o mundo guarda tudo no próprio diário.
        const fresh = record({ secret: "O sótão." })
        const { result } = await incorporate((await make(content({ records: [fresh] }), null))._id, { destination: { type: "world" }, choices: { [fresh.id]: "new" } })
        const saved = await entry(result!.entries[0]!.entryId)
        expect(saved!.draft.body).toContain("Uma loja torta.")
        expect(saved!.draft.body).toContain("O sótão.")
    })

    it("adaptar troca o trecho lido; se ele mudou depois, recusa", async () => {
        const old = { ...emptyBlock("aloud"), text: "Runas brilham." } as PrepContent
        const adapt = () => make(content({ blocks: [block({ ...old, text: "As runas apagam." } as PrepContent, { id: P("runas"), revision: 1, before: old })] }))
        const [first, late] = [await adapt(), await adapt()]
        await incorporate(first._id)
        expect(await sessionBlocks().find({ sceneId: HERE.sceneId }).toArray()).toMatchObject([{ _id: P("runas"), content: { text: "As runas apagam." }, revision: 2 }])
        await incorporate(late._id, {}, 1, 409)
        // Levado para outra cena, vira um trecho novo: o de lá não tinha o que trocar.
        await incorporate(late._id, { destination: { type: "scene", sessionId: S, sceneId: P("Altar") } })
        expect(await sessionBlocks().countDocuments({ sceneId: P("Altar") })).toBe(1)
    })

    it("campanha arquivada e vínculo perdido recusam na hora de incorporar", async () => {
        const { draft } = await shop()
        const m = await master()
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect((await incorporate(draft._id, {}, 1, 409)).code).toBe("ARCHIVED")
        await expect(incorporateImprovisation(m, draft._id, 1, {})).rejects.toMatchObject({ code: "ARCHIVED" })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "active" } })
        await MemberModel.updateOne({ campaignId: world.id, userId: U.gm }, { $set: { status: "removed" } })
        await expect(incorporateImprovisation(m, draft._id, 1, {})).rejects.toMatchObject({ status: expect.any(Number) })
        expect((await improvisations().findOne({ _id: draft._id }))!.status).toBe("draft")
    })
})

describe("partida em andamento", () => {
    it("passa a usar o roteiro novo sem mexer em marca, cena em jogo ou anotação", async () => {
        const { play } = await start()
        await read(playApi(`${play.id}/current`, "POST", { sceneId: P("Portão"), sceneRevision: null }, { rev: 0, operation: op() }))
        const before = (await loadPlay(play.id)).state
        const { draft } = await shop()
        expect((await incorporate(draft._id)).result!.play).toBe("updated")
        const after = await loadPlay(play.id)
        expect(after).toMatchObject({ changed: false, versions: [{}, {}], state: before })
        expect(after.script.blocks.map((row) => row.content.title)).toContain("Bram")
    })

    it("guarda quem incorporou, em que partida nasceu e o que virou cada registro", async () => {
        const known = await addEntry({ title: "Bram", kind: "npc" })
        const before = await entry(known.id)
        const { play } = await start()
        const { draft, owner, place, rumor } = await shop(play.id)
        audit.mockClear()
        await incorporate(draft._id)
        const doc = await improvisations().findOne({ _id: draft._id })
        expect(doc).toMatchObject({ status: "incorporated", createdBy: U.gm, playId: play.id, place: HERE, result: { sceneId: HERE.sceneId, play: "updated" } })
        expect(doc!.result!.entries).toEqual([
            { recordId: owner.id, entryId: known.id, created: false },
            { recordId: place.id, entryId: place.id, created: true },
            { recordId: rumor.id, entryId: rumor.id, created: true },
        ])
        for (const { id } of [place, rumor]) expect(await entry(id)).toMatchObject({ createdBy: U.gm, updatedBy: U.gm, operation: `improvisation:${draft._id}:${id}` })
        expect(await entry(known.id)).toEqual(before)
        const depois = { action: "incorporar", kind: "merchant", destination: "scene", created: 2, linked: 1, blocks: 1, play: "updated" }
        expect(audit.mock.calls.filter(([row]) => row.entidade === "ImprovisoCampanha")).toEqual([[{ userId: U.gm, entidade: "ImprovisoCampanha", entidadeId: draft._id, acao: "ATUALIZAR", depois }]])
    })

    it("com outra mudança pendente, a troca de roteiro fica com o mestre", async () => {
        const { play } = await start()
        await sessionBlocks().updateOne({ _id: P("runas") }, { $set: { "content.text": "Rascunho do mestre." } })
        const { draft } = await shop()
        expect((await incorporate(draft._id)).result!.play).toBe("pending")
        const after = await loadPlay(play.id)
        expect(after).toMatchObject({ changed: true, versions: [{}] })
        expect(JSON.stringify(after.script)).toContain("Runas brilham.")
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(fresh)

    it("incorporar conta uma vez, mesmo repetido ou pedido duas vezes ao mesmo tempo", async () => {
        const { draft } = await shop()
        const m = await master()
        await Promise.all([incorporateImprovisation(m, draft._id, 1, {}), incorporateImprovisation(m, draft._id, 1, {})])
        await incorporate(draft._id)
        expect(results("improvise.incorporate")).toEqual({ ok: 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Bram|Empório|Vallaki|${world.id}|${U.gm}`))
    })

    it("a recusa e a disputa com outra janela não são defeito, e depois ainda dá certo", async () => {
        const { draft } = await shop()
        await incorporate(draft._id, { destination: { type: "scene", sessionId: S, sceneId: randomUUID() } }, 1, 400)
        await incorporate(draft._id, {}, 9, 409)
        await incorporate(draft._id)
        expect(results("improvise.incorporate")).toEqual({ refused: 1, conflict: 1, ok: 1 })
    })

    it("desligada, o improviso entra igual e nada é contado", async () => {
        telemetry.configure({ enabled: false })
        const { draft } = await shop()
        expect((await incorporate(draft._id)).status).toBe("incorporated")
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })
})
