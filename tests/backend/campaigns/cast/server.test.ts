import { randomUUID } from "node:crypto"
import sharp from "sharp"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { CastDto, CastMemberDto } from "@/features/campaigns/cast/dto"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { castMembers } from "@/features/campaigns/models/cast"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Assets, Jobs } from "@/features/campaigns/models/media"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { castRoute } from "@/features/campaigns/server/cast/route"
import { recoverCast } from "@/features/campaigns/server/cast/recovery"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { tokenService } from "@/features/campaigns/server/tokens"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { MonsterModel } from "@/features/monsters/models/monster"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { add, P, plan } from "../plan/build"
import { resetPreps, agent } from "../session-prep/mocks"
import { addMaterial } from "../structure/mocks"
import { addCharacter, addEntry, addNpc, caller, editEntry, journal, link, npcs, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, storage, U } from "../world/mocks"
import { image, resetCast, SHEET, writer } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("./mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => (await import("./mocks")).settings)
vi.mock("@/features/perfix/server/access", async () => (await import("./mocks")).access)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

setupWorld()
beforeAll(async () => {
    image.png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#884422" } }).png().toBuffer()
})
beforeEach(async () => {
    resetPreps()
    resetCast()
    holdCastWorker(true)
    storage.getFileObject.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array(image.png)).body }))
    storage.uploadFile.mockReset()
    await Promise.all([castMembers().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), structureStages().deleteMany({}), AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), Npcs.deleteMany({}), Assets.deleteMany({}), Jobs.deleteMany({}), Tokens.deleteMany({}), TokenOps.deleteMany({}), MonsterModel.collection.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1"), add("Fosso", "scene", "Noite 1"), add("Noite 2", "session", "A cripta"), add("Salão", "scene", "Noite 2")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
})

const [ONE, TWO] = [P("Noite 1"), P("Noite 2")]
const api = caller("cast", castRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)
const load = (id = ONE) => read(api(id)) as Promise<CastDto>
const of = (dto: CastDto, name: string) => dto.members.find((row) => row.name === name)!
/** Escreve um trecho do roteiro pela rota do roteiro. */
const write = async (scene: string, content: PrepContent, session = ONE) => {
    const id = randomUUID()
    await read(script(`${session}/blocks`, "POST", { id, sceneId: P(scene), index: null, content }))
    return id
}
const guide = { ...emptyBlock("npc", "Mira"), attitude: "Desconfiada.", play: "Fala baixo.", knows: "A porta pede sangue.", hides: "Ela abriu a cripta.", objective: "Levar o grupo à cripta." } as PrepContent
const fight = (count = 3, name = "Goblin") => ({ ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id: randomUUID(), name, ref: null, count, role: "Cercam o grupo." }] }) as PrepContent
const catalog = async (name = "Goblin", over: object = {}) =>
    String((await MonsterModel.collection.insertOne({ name, originalName: name, status: "active", source: "Manual", description: "Pequeno e verde.", type: "humanoid", size: "S", alignment: "NE", armorClass: "15", hitPointsFormula: "2d6", speed: "9 m", challengeRating: "1/4", attributes: { strength: 8, dexterity: 14, constitution: 10, intelligence: 10, wisdom: 8, charisma: 8 }, ...over } as never)).insertedId)
const picture = async (name = "Mapa") => String((await Assets.create({ campaignId: world.id, memberId: "m", createdBy: U.gm, name, mime: "image/png", size: 1, key: randomUUID(), origin: "upload", status: "ready" }))._id)
const body = (rows: CastMemberDto[], images = "none") => ({ items: rows.map(({ id, revision }) => ({ id, revision })), images })
const prepare = (rows: CastMemberDto[], images = "none", status = 202, id = ONE) => read(api(`${id}/prepare`, "POST", body(rows, images)), status)
const on = (row: CastMemberDto, action: string, data: unknown = {}, status = 200, id = ONE) => read(api(`${id}/${row.id}/${action}`, "POST", data, { rev: row.revision }), status) as Promise<CastDto & { code: string }>
const sweep = async () => {
    await castMembers().updateMany({}, { $set: { next: 0 } })
    await sweepCast({ schedule: false })
}
/** Roda a fila até ninguém ter nada pendente (a geração de imagem corre em paralelo). */
const work = () =>
    vi.waitFor(async () => {
        await sweep()
        expect(await castMembers().countDocuments({ busy: true })).toBe(0)
    })
const run = async (rows: CastMemberDto[], images = "none", id = ONE) => {
    await prepare(rows, images, 202, id)
    await work()
    return load(id)
}
const sheets = () => Npcs.find({ campaignId: world.id, active: true }).sort({ _id: 1 }).lean()
/** O que o mestre faz direto na ficha, pela rota de NPCs. */
const editSheet = async (id: string, change: (block: Record<string, unknown>) => void) => {
    const doc = (await Npcs.findById(id))!
    const block = { ...(doc.statBlock as Record<string, unknown>) }
    change(block)
    doc.statBlock = block as never
    doc.markModified("statBlock")
    doc.revision++
    await doc.save()
}

describe("acesso", () => {
    it("é só do mestre dono: jogador é recusado, simulação e outra campanha não acham nada, e a arquivada só consulta", async () => {
        await write("Portão", guide)
        const { members } = await load()
        await read(api(ONE, "GET", undefined, { as: U.A }), 403)
        await read(api(ONE, "GET", undefined, { as: U.admin }), 404)
        await read(api(`${ONE}/prepare`, "POST", body(members), { as: U.A }), 403)
        state.realUserId = U.admin
        await read(api(ONE), 404)
        state.realUserId = undefined
        await read(api(ONE, "GET", undefined, { campaign: world.other }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
        expect(await load()).toMatchObject({ canEdit: false, members: [{ name: "Mira" }] })
        await read(api(`${ONE}/prepare`, "POST", body(members)), 409)
        await read(api(`${ONE}/${members[0]!.id}/update`, "POST", { keep: true }), 409)
        expect(await Npcs.countDocuments()).toBe(0)
    })
})

describe("o cenário da tarefa", () => {
    it("prepara uma pessoa recorrente e três goblins com PV próprio, só para o mestre", async () => {
        const goblinId = await catalog()
        await write("Portão", guide)
        await write("Portão", fight())
        const before = await load()
        expect(before.members.map((row) => [row.name, row.count, row.sheet.choice?.kind])).toEqual([["Mira", 1, "ai"], ["Goblin", 3, "catalog"]])
        expect(await read(api(`${ONE}/estimate`, "POST", body(before.members)))).toMatchObject({ participants: 2, sheets: 4, records: 1, writes: 1, images: 0 })
        expect(writer.generate).not.toHaveBeenCalled()

        const after = await run(before.members)
        const rows = await sheets()
        expect(rows.map((row) => (row.statBlock as { name: string }).name).sort()).toEqual(["Goblin 1", "Goblin 2", "Goblin 3", "Mira"])
        const goblins = rows.filter((row) => row.sourceKind === "monster")
        expect(goblins.map((row) => [row.sourceId, row.hpMax, row.hpCurrent])).toEqual([[goblinId, 7, 7], [goblinId, 7, 7], [goblinId, 7, 7]])
        expect(rows.every((row) => !row.controllerMemberId && !row.permissions?.read)).toBe(true)
        expect(writer.generate).toHaveBeenCalledTimes(1)

        // A pessoa vira registro no mundo e o roteiro passa a apontar para ele; os goblins, não.
        const mira = of(after, "Mira")
        const entry = await JournalEntries.findOne({ campaignId: world.id, "draft.title": "Mira" }).lean()
        // O registro nasce só do mestre.
        expect(entry).toMatchObject({ publication: null, draft: { subject: { kind: "npc", id: mira.sheets[0]!.npcId } } })
        expect(mira).toMatchObject({ entry: { id: String(entry!._id) }, review: true, sheet: { state: "ready" }, sheets: [{ state: "ready", hp: { current: 27, max: 27 } }] })
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
        expect(((await read(script(ONE))) as SessionPrepDto).blocks.find((row) => row.content.kind === "npc")!.content).toMatchObject({ ref: { type: "entry", id: String(entry!._id) } })

        // Ferir um não fere os outros.
        await Npcs.updateOne({ _id: goblins[1]!._id }, { hpCurrent: 2 })
        expect(of(await load(), "Goblin").sheets.map((row) => row.hp?.current)).toEqual([7, 2, 7])
    })
    it("reabre a mesma pessoa em outra sessão com o PV, a ficha e as permissões que ela tinha", async () => {
        await write("Portão", guide)
        const first = await run((await load()).members)
        const npcId = of(first, "Mira").sheets[0]!.npcId!
        await Npcs.updateOne({ _id: npcId }, { hpCurrent: 3, controllerMemberId: world.a, permissions: { read: true, edit: false, move: true } })
        await write("Salão", { ...guide } as PrepContent, TWO)
        const second = of(await load(TWO), "Mira")
        expect(second).toMatchObject({ sheet: { choice: { kind: "linked", npcId }, state: "ready" }, sheets: [{ npcId, hp: { current: 3 } }] })
        await prepare([second], "none", 202, TWO)
        await work()
        expect(await Npcs.countDocuments({ campaignId: world.id })).toBe(1)
        expect(await Npcs.findById(npcId).lean()).toMatchObject({ hpCurrent: 3, controllerMemberId: world.a, permissions: { read: true, move: true } })
        expect(writer.generate).toHaveBeenCalledTimes(1)
    })
    it("separa os grupos de cada encontro", async () => {
        await catalog()
        await write("Portão", fight(2))
        await write("Fosso", fight(2))
        const { members } = await load()
        expect(members.map((row) => [row.name, row.count])).toEqual([["Goblin", 2], ["Goblin", 2]])
        await run(members)
        expect(await sheets()).toHaveLength(4)
    })
})

describe("escolhas do mestre", () => {
    it("deixa o homônimo fora do lote sem travar os outros e segue com a escolha feita", async () => {
        await catalog()
        const a = await addEntry({ title: "Tobias" })
        await addEntry({ title: "Tobias" })
        await write("Portão", { ...emptyBlock("npc", "Tobias"), attitude: "Calado." } as PrepContent)
        await write("Portão", fight(1))
        const { members } = await load()
        const tobias = members.find((row) => row.name === "Tobias")!
        expect(tobias).toMatchObject({ sheet: { choice: null }, doubt: { entries: [{ name: "Tobias" }, { name: "Tobias" }] } })
        await run(members)
        expect((await sheets()).map((row) => (row.statBlock as { name: string }).name)).toEqual(["Goblin"])
        const chosen = of(await on(of(await load(), "Tobias"), "update", { entry: a.id }), "Tobias")
        expect(chosen).toMatchObject({ entry: { id: a.id }, doubt: null, sheet: { choice: { kind: "ai" } } })
        await run([chosen])
        expect((await sheets())).toHaveLength(2)
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(2)
    })
    it("registro com quantidade maior que um vira grupo sem tomar a ficha do registro", async () => {
        const entry = await addEntry({ title: "Goblins Cragmaw" })
        await write("Portão", { ...emptyBlock("encounter", "Covil"), type: "combat", participants: [{ id: randomUUID(), name: "Goblins Cragmaw", ref: { type: "entry", id: entry.id }, count: 2, role: "" }] } as PrepContent)
        const { members } = await load()
        expect(members[0]).toMatchObject({ entry: { id: entry.id }, count: 2, sheet: { choice: { kind: "ai" } } })
        await run(members)
        expect(await sheets()).toHaveLength(2)
        expect((await JournalEntries.findById(entry.id).lean())!.draft.subject).toBeFalsy()
    })
    it("recusa a revisão antiga e a referência de outra campanha", async () => {
        await write("Portão", guide)
        const mira = of(await load(), "Mira")
        await on(mira, "update", { guidance: "Mais velha." })
        expect((await on(mira, "update", { guidance: "Outra." }, 409)).code).toBe("REVISION_CONFLICT")
        await prepare([mira], "none", 409)
        const now = of(await load(), "Mira")
        const foreign = await Npcs.create({ campaignId: world.other, statBlock: { name: "Alheia" }, instanceNumber: 1, operation: "x", sourceKind: "custom", createdBy: U.gm, hpMax: 4, hpCurrent: 4 })
        await on(now, "update", { sheet: { kind: "linked", npcId: String(foreign._id) } }, 400)
        await on(now, "update", { control: { memberId: String(foreign._id), permissions: { read: true, edit: false, move: false } } }, 400)
        await on(now, "update", { entry: String(foreign._id) }, 400)
    })
    it("muda a quantidade: só retira a ficha em que ninguém mexeu", async () => {
        await catalog()
        await write("Portão", fight(3))
        const goblin = of(await run((await load()).members), "Goblin")
        await Npcs.updateOne({ _id: goblin.sheets[2]!.npcId }, { hpCurrent: 1 })
        const fewer = of(await on(goblin, "update", { count: 2 }), "Goblin")
        expect(fewer.sheets.map((row) => row.n)).toEqual([1, 3])
        const one = of(await on(fewer, "update", { count: 1 }), "Goblin")
        expect(one.sheets.map((row) => [row.n, row.hp?.current])).toEqual([[3, 1]])
        const more = of(await on(one, "update", { count: 2 }), "Goblin")
        expect(more.sheets.map((row) => [row.n, row.state])).toEqual([[3, "ready"], [4, "pending"]])
        await run([more])
        expect(await sheets()).toHaveLength(2)
    })
    it("aplica o controle às fichas já criadas", async () => {
        await catalog()
        await write("Portão", fight(2))
        const goblin = of(await run((await load()).members), "Goblin")
        await on(goblin, "update", { control: { memberId: world.a, permissions: { read: true, edit: false, move: true } } })
        expect((await sheets()).map((row) => [row.controllerMemberId, row.permissions?.move])).toEqual([[world.a, true], [world.a, true]])
    })
    it("a ficha removida não volta sozinha, só quando o mestre pede", async () => {
        await catalog()
        await write("Portão", fight(2))
        const goblin = of(await run((await load()).members), "Goblin")
        const npc = (await Npcs.findById(goblin.sheets[0]!.npcId))!
        await read(npcs(`${npc._id}`, "DELETE", undefined, { rev: npc.revision }))
        const left = of(await load(), "Goblin")
        expect(left.sheets.map((row) => row.state)).toEqual(["gone", "ready"])
        await prepare([left], "none", 400)
        const renewed = of(await on(left, "renew", { slot: 1 }), "Goblin")
        await run([renewed])
        expect(of(await load(), "Goblin").sheets.map((row) => row.state)).toEqual(["ready", "ready"])
        expect(await sheets()).toHaveLength(2)
    })
})

describe("a ficha escrita", () => {
    it("mostra a origem de cada parte e nunca manda à IA o que ela sabe ou esconde", async () => {
        const material = await addMaterial(world.id, "Aventura", "Mira usa cota de malha e tem classe de armadura 15. Ela vive perto da ponte.")
        await (await import("@/features/campaigns/models/materials")).parts().updateMany({ campaignId: world.id }, [{ $set: { fold: { $toLower: "$text" } } }])
        writer.answer = () => ({ sheet: { ...SHEET, description: "<b>Capa</b> cinza." }, origins: [{ field: "armorClass", label: null, from: "F1", quote: "tem classe de armadura 15" }, { field: "speed", label: null, from: "F1", quote: "frase que não existe no livro" }] })
        await write("Portão", guide)
        const mira = of(await run((await load()).members), "Mira")
        const origin = (field: string) => mira.trace.find((row) => row.field === field)
        expect(origin("armorClass")).toMatchObject({ origin: "material", sources: [{ materialId: material }] })
        expect(origin("speed")).toMatchObject({ origin: "ai", sources: [] })
        const sent = writer.generate.mock.calls.map(([call]) => call.prompt).join("\n")
        expect(sent).toContain("Desconfiada.")
        for (const secret of ["A porta pede sangue", "Ela abriu a cripta", "Levar o grupo à cripta"]) expect(sent).not.toContain(secret)
        const [npc] = await sheets()
        expect(npc!.masterNotes).toContain("Ela abriu a cripta.")
        expect((npc!.statBlock as { description: string }).description).toBe("Capa cinza.")
        expect(writer.generate.mock.calls[0]![0].consumption.origin).toBe("campaign-cast")
    })
    it("falha com motivo claro quando a resposta não serve, e tentar de novo não duplica", async () => {
        writer.answer = () => ({ sheet: { ...SHEET, attributes: {} } })
        await catalog()
        await write("Portão", guide)
        await write("Portão", fight(1))
        const failed = await run((await load()).members)
        expect(of(failed, "Mira").sheet).toMatchObject({ state: "failed", failure: expect.any(String) })
        expect(of(failed, "Goblin").sheet.state).toBe("ready")
        writer.answer = () => ({ sheet: SHEET, origins: [] })
        await on(of(failed, "Mira"), "update", { guidance: "Uma guia." })
        await run([of(await load(), "Mira")])
        expect(await sheets()).toHaveLength(2)
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
    })
    it("refazer mantém o que o mestre mudou como sugestão e não toca no PV", async () => {
        await write("Portão", guide)
        const mira = of(await run((await load()).members), "Mira")
        const npcId = mira.sheets[0]!.npcId!
        await editSheet(npcId, (sheet) => void (sheet.armorClass = "18"))
        await Npcs.updateOne({ _id: npcId }, { hpCurrent: 5 })
        writer.answer = () => ({ sheet: { ...SHEET, armorClass: "13", description: "Agora de vermelho.", hitPointsFormula: "10d8 + 10" }, origins: [] })
        await on(mira, "rewrite", { guidance: "Mais forte." })
        await work()
        const again = of(await load(), "Mira")
        expect(again.suggestion).toEqual(["armorClass"])
        const doc = (await Npcs.findById(npcId).lean())!
        expect(doc).toMatchObject({ hpCurrent: 5, hpMax: 27, statBlock: { armorClass: "18", description: "Agora de vermelho.", hitPointsFormula: "10d8 + 10" } })
        const accepted = of(await on(again, "suggestion", { accept: true }), "Mira")
        expect(accepted.suggestion).toEqual([])
        expect((await Npcs.findById(npcId).lean())!.statBlock).toMatchObject({ armorClass: "13" })
        expect(of(await on(accepted, "review"), "Mira").review).toBe(false)
    })
    it("retoma depois de uma queda sem escrever, criar ou cobrar de novo", async () => {
        await write("Portão", { ...emptyBlock("encounter", "Covil"), type: "combat", participants: [{ id: randomUUID(), name: "Cultista", ref: null, count: 3, role: "" }] } as PrepContent)
        const { members } = await load()
        await prepare(members)
        await work()
        // Como se o processo tivesse caído com uma ficha criada e o participante ainda na fila.
        const doc = (await castMembers().findOne({}))!
        await castMembers().updateOne({ _id: doc._id }, { $set: { busy: true, claim: "morto", until: 0, "sheet.state": "running", slots: doc.slots.map((slot) => ({ ...slot, npcId: null, state: "pending" as const })), written: null } })
        expect(await recoverCast()).toBe(1)
        await work()
        expect(await sheets()).toHaveLength(3)
        expect(writer.generate).toHaveBeenCalledTimes(1)
        expect(of(await load(), "Cultista").sheets.map((row) => row.state)).toEqual(["ready", "ready", "ready"])
    })
    it("sem o agente, o catálogo segue e a ficha escrita é recusada com a saída", async () => {
        agent.available = false
        await catalog()
        await write("Portão", guide)
        await write("Portão", fight(1))
        const dto = await load()
        expect(dto.ai.available).toBe(false)
        await prepare([of(dto, "Mira")], "none", 409)
        await run([of(dto, "Goblin")])
        expect(await sheets()).toHaveLength(1)
    })
})

describe("retrato", () => {
    const withImage = (row: CastMemberDto, over: object) => on(row, "update", { image: { kind: "generate", assetId: null, prompt: "", ...over } })
    it("gera uma imagem para o grupo e põe um arquivo próprio em cada ficha, uma vez só", async () => {
        await catalog()
        await write("Portão", fight(3))
        const goblin = of(await withImage(of(await load(), "Goblin"), {}), "Goblin")
        expect(await read(api(`${ONE}/estimate`, "POST", body([goblin], "generate")))).toMatchObject({ images: 1, quota: 10 })
        await run([goblin], "generate")
        expect(image.generate).toHaveBeenCalledTimes(1)
        const keys = (await sheets()).map((row) => row.portraitKey)
        expect(new Set(keys).size).toBe(3)
        expect(keys.every(Boolean)).toBe(true)
        await prepare([of(await load(), "Goblin")], "generate", 400)
        expect(await Assets.countDocuments({ campaignId: world.id })).toBe(1)
    })
    it("usa a imagem da biblioteca com o nome dele e nunca troca o retrato do mestre", async () => {
        const asset = await picture("Goblin")
        await catalog()
        await write("Portão", fight(2))
        const goblin = of(await load(), "Goblin")
        expect(goblin.image).toMatchObject({ kind: "library", assetId: asset })
        const done = of(await run([goblin], "existing"), "Goblin")
        expect(done.sheets.every((row) => row.image)).toBe(true)
        await Npcs.updateOne({ _id: done.sheets[0]!.npcId }, { portraitKey: "do-mestre" })
        const other = await picture("Outra")
        await run([of(await on(done, "update", { image: { kind: "library", assetId: other, prompt: "" } }), "Goblin")], "existing")
        const [first, second] = await sheets()
        expect(first!.portraitKey).toBe("do-mestre")
        expect(second!.portraitAsset).toBe(other)
    })
    it("num registro que os jogadores leem, o retrato preparado só chega a eles quando o mestre salva a entrada", async () => {
        const over = { title: "Mira", body: "Guia da vila.", visibility: { mode: "party", memberIds: [] } }
        const entry = await addEntry(over)
        const asset = await picture("Mira")
        await write("Portão", guide)
        const mira = of(await load(), "Mira")
        expect(mira.image).toMatchObject({ kind: "library", assetId: asset })
        await run([mira], "existing")
        const [sheet] = await sheets()
        expect(sheet!.portraitKey).toBeTruthy()
        const seen = async () => ((await read(journal(`entries/${entry.id}`, "GET", undefined, { as: U.A }))) as { portraitUrl: string | null }).portraitUrl
        const held = (await JournalEntries.findById(entry.id).lean())!
        expect(held).toMatchObject({ dirty: true, draft: { subject: { id: String(sheet!._id) } } })
        expect(await seen()).toBeNull()
        await editEntry(entry.id, held.revision, { ...over, subject: { kind: "npc", id: String(sheet!._id) } })
        expect(await seen()).toBeTruthy()
    })
    it("falha antes do envio tenta de novo sozinha; depois do envio só com outro pedido, e a ficha fica", async () => {
        await write("Portão", guide)
        image.fail = "before"
        const mira = of(await withImage(of(await load(), "Mira"), {}), "Mira")
        await prepare([mira], "generate")
        await vi.waitFor(async () => {
            await sweep()
            expect(image.generate.mock.calls.length).toBeGreaterThan(1)
        })
        image.fail = "after"
        await work()
        const failed = of(await load(), "Mira")
        expect(failed).toMatchObject({ sheet: { state: "ready" }, image: { state: "failed", failure: expect.stringContaining("cobrada") }, sheets: [{ state: "ready" }] })
        const before = image.generate.mock.calls.length
        await sweep()
        expect(image.generate).toHaveBeenCalledTimes(before)
        image.fail = null
        await run([failed], "generate")
        expect(image.generate).toHaveBeenCalledTimes(before + 1)
        expect(of(await load(), "Mira").sheets[0]!.image).toBeTruthy()
        expect(await sheets()).toHaveLength(1)
    })
    it("cota esgotada espera e mostra quando libera", async () => {
        image.limit = 1
        await Jobs.create({ campaignId: world.id, createdBy: U.gm, memberId: "m", operation: "antes", request: "{}", status: "done", counts: true })
        await write("Portão", guide)
        await prepare([of(await withImage(of(await load(), "Mira"), {}), "Mira")], "generate")
        await sweep()
        const waiting = of(await load(), "Mira")
        expect(waiting).toMatchObject({ busy: true, sheet: { state: "ready" }, image: { state: "queued", retryAt: expect.any(String) } })
        expect(image.generate).not.toHaveBeenCalled()
        expect(of(await on(waiting, "cancel"), "Mira")).toMatchObject({ busy: false, image: { state: "idle", retryAt: null } })
    })
})

describe("levar à cena", () => {
    const scene = async () => {
        const entry = { campaignId: world.id, operation: randomUUID(), createdBy: U.gm }
        const asset = await MapAssets.create({ ...entry, width: 1400, height: 1000, state: "ready", storageKey: "mapa", mimeType: "image/png" })
        const map = await Maps.create({ ...entry, status: "active", name: "Mapa" })
        const version = await MapVersions.create({ ...entry, mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
        return String((await Scenes.create({ ...entry, name: "Portão", mapId: String(map._id), mapVersionId: String(version._id), grid: initialGrid, revision: 1 }))._id)
    }
    it("põe todos no rascunho, na escala de cada um, ocultos, sem repetir, num passo de desfazer", async () => {
        const sceneId = await scene()
        await catalog("Ogro", { size: "L" })
        await write("Portão", fight(2, "Ogro"))
        const ogre = of(await run((await load()).members), "Ogro")
        publish.mockClear()
        const place = () => read(api(`${ONE}/place`, "POST", { sceneId, members: [ogre.id] })) as Promise<{ placed: number; skipped: number; cast: CastDto }>
        expect(await place()).toMatchObject({ placed: 2, skipped: 0 })
        const rows = await Tokens.find({ sceneId }).lean()
        expect(rows.every((row) => !row.live)).toBe(true)
        expect(rows.map((row) => row.draft).map((token) => [token!.size.width, token!.hidden])).toEqual([[2, true], [2, true]])
        expect(new Set(rows.map((row) => JSON.stringify(row.draft!.position))).size).toBe(2)
        for (const [channels] of publish.mock.calls) expect(JSON.stringify(channels)).not.toContain(U.A)
        const again = await place()
        expect(again).toMatchObject({ placed: 0, skipped: 2 })
        expect(of(again.cast, "Ogro").sheets.map((row) => row.scenes)).toEqual([[sceneId], [sceneId]])

        const current = (await Scenes.findById(sceneId).lean())!
        const last = await TokenOps.findOne({ sceneId, state: "undo" }).lean()
        const undo = { method: "POST", headers: new Headers({ "If-Match": String(current.revision), "X-Operation": randomUUID() }), url: "https://local.invalid", json: async () => ({ action: "undo", operation: last!.operation }) }
        await tokenService(true, { id: world.id, sceneId, path: ["commands"] }, undo as never, { id: U.gm })
        expect((await Tokens.find({ sceneId }).lean()).filter((row) => row.draft)).toHaveLength(0)
    })
    it("recusa cena de outra campanha e quem ainda não tem ficha", async () => {
        await write("Portão", guide)
        const mira = of(await load(), "Mira")
        await read(api(`${ONE}/place`, "POST", { sceneId: await scene(), members: [mira.id] }), 400)
        await run([mira])
        const foreign = String((await Scenes.create({ campaignId: world.other, createdBy: U.gm, name: "Fora", mapId: "a", mapVersionId: "b", grid: initialGrid, revision: 1 }))._id)
        await read(api(`${ONE}/place`, "POST", { sceneId: foreign, members: [mira.id] }), 400)
        expect(await Tokens.countDocuments()).toBe(0)
    })
})

describe("sigilo e roteiro", () => {
    it("avisa só o mestre, e eventos e auditoria não levam nomes nem segredos", async () => {
        await write("Portão", guide)
        publish.mockClear()
        audit.mockClear()
        await run((await load()).members)
        const cast = publish.mock.calls.filter(([, event]) => event === CAMPAIGN_EVENTS.cast)
        expect(cast.length).toBeGreaterThan(0)
        for (const [channels, , payload] of cast) {
            expect(JSON.stringify(channels)).toContain(U.gm)
            expect(JSON.stringify(channels)).not.toMatch(new RegExp(`${U.A}|${U.B}`))
            expect(payload).toEqual({ campaignId: world.id })
        }
        expect(JSON.stringify([publish.mock.calls, audit.mock.calls])).not.toMatch(/Mira|cripta|sangue|Desconfiada/)
        const [npc] = await sheets()
        await read(npcs(String(npc!._id), "GET", undefined, { as: U.A }), 404)
    })
    it("quem sai do roteiro some se não tem ficha, e continua fora da lista se tem", async () => {
        const id = await write("Portão", guide)
        const { members } = await load()
        await sessionBlocks().updateOne({ _id: id }, { $set: { removed: true } })
        expect((await load()).members).toEqual([])
        await sessionBlocks().updateOne({ _id: id }, { $set: { removed: false } })
        const back = await load()
        expect(back.members[0]!.id).not.toBe(members[0]!.id)
        await run(back.members)
        await sessionBlocks().updateOne({ _id: id }, { $set: { removed: true } })
        expect((await load()).members).toMatchObject([{ name: "Mira", listed: false }])
        expect(await sheets()).toHaveLength(1)
    })
    it("reconhece quem já tem ficha e deixa o personagem de jogador de fora", async () => {
        const npc = await addNpc("Aria")
        const aria = await addEntry({ title: "Aria" })
        await read(link("npc", npc.id, { id: aria.id, revision: aria.revision }), 201)
        const hero = await addCharacter("Bruenor")
        const bruenor = await addEntry({ title: "Bruenor" })
        await read(link("character", hero._id, { id: bruenor.id, revision: bruenor.revision }), 201)
        for (const name of ["Aria", "Bruenor"]) await write("Portão", { ...emptyBlock("npc", name), attitude: "Leal." } as PrepContent)
        expect((await load()).members).toMatchObject([{ name: "Aria", sheet: { choice: { kind: "linked", npcId: npc.id } } }])
        expect((await load()).members).toHaveLength(1)
    })
})
