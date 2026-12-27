import { randomUUID } from "node:crypto"
import { releaseImageQuotaWaits } from "@/lib/db/migrations/release-image-quota-waits"
import sharp from "sharp"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { CastDto, CastMemberDto } from "@/features/campaigns/cast/dto"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { castMembers } from "@/features/campaigns/models/cast"
import { Combats } from "@/features/campaigns/models/combats"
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
import { joinByInvite, rotateInvite } from "@/features/campaigns/server/invites"
import { removeMember } from "@/features/campaigns/server/members"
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
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"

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
const withImage = (row: CastMemberDto, over: object) => on(row, "update", { image: { kind: "generate", assetId: null, prompt: "", ...over } })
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
    describe("duas sessões abertas antes de preparar a mesma pessoa", () => {
        const both = async () => {
            await write("Portão", guide)
            await write("Salão", { ...guide } as PrepContent, TWO)
            return [of(await load(), "Mira"), of(await load(TWO), "Mira")] as const
        }
        const entries = () => JournalEntries.countDocuments({ campaignId: world.id })
        it("a segunda usa a ficha que a primeira criou, com o PV de agora", async () => {
            const [first, second] = await both()
            const npcId = of(await run([first]), "Mira").sheets[0]!.npcId!
            await Npcs.updateOne({ _id: npcId }, { hpCurrent: 3 })
            const after = of(await run([second], "none", TWO), "Mira")
            expect(after).toMatchObject({ sheet: { choice: { kind: "linked", npcId } }, sheets: [{ npcId, hp: { current: 3 } }], entry: { name: "Mira" } })
            expect([await sheets().then((rows) => rows.length), await entries(), writer.generate.mock.calls.length]).toEqual([1, 1, 1])
            expect(((await read(script(TWO))) as SessionPrepDto).blocks[0]!.content).toMatchObject({ ref: { type: "entry", id: after.entry!.id } })
        })
        it("com a primeira ainda na fila, a segunda espera em vez de duplicar", async () => {
            const [first, second] = await both()
            await prepare([first])
            await prepare([second], "none", 409, TWO)
            await work()
            expect(of(await load(TWO), "Mira").sheet.choice).toMatchObject({ kind: "linked" })
            expect([await sheets().then((rows) => rows.length), await entries()]).toEqual([1, 1])
        })
        it("pedidos ao mesmo tempo criam um registro e uma ficha só", async () => {
            const [first, second] = await both()
            const answers = await Promise.all([api(`${ONE}/prepare`, "POST", body([first])), api(`${TWO}/prepare`, "POST", body([second]))])
            expect(answers.map((answer) => (answer as Response).status).sort()).toEqual([202, 409])
            await work()
            expect([await sheets().then((rows) => rows.length), await entries()]).toEqual([1, 1])
        })
        it("quem o mestre disse ser outra pessoa continua sendo outra", async () => {
            const [first, second] = await both()
            await run([first])
            const other = of(await on(of(await load(TWO), "Mira"), "update", { entry: null }, 200, TWO), "Mira")
            expect(second.id).toBe(other.id)
            await run([other], "none", TWO)
            expect([await sheets().then((rows) => rows.length), await entries()]).toEqual([2, 2])
        })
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
    it("diminui e aumenta de novo: as fichas novas são outras, e o grupo fica completo", async () => {
        await catalog()
        await write("Portão", fight(3))
        const three = of(await run((await load()).members), "Goblin")
        const one = of(await on(three, "update", { count: 1 }), "Goblin")
        expect(one.sheets.map((row) => row.n)).toEqual([1])
        const again = of(await run([of(await on(one, "update", { count: 3 }), "Goblin")]), "Goblin")
        expect(again.sheets.map((row) => [row.n, row.state])).toEqual([[1, "ready"], [4, "ready"], [5, "ready"]])
        expect(new Set([...three.sheets, ...again.sheets].map((row) => row.npcId)).size).toBe(5)
        expect(await sheets()).toHaveLength(3)
    })
    it("homônimos no roteiro: a linha do encontro só vira ficha depois da escolha, e a mesma pessoa leva um token só", async () => {
        const [a, b] = [await addEntry({ title: "Tobias" }), await addEntry({ title: "Tobias" })]
        for (const { id } of [a, b]) await write("Portão", { ...emptyBlock("npc", "Tobias"), ref: { type: "entry", id }, attitude: "Calado." } as PrepContent)
        await write("Portão", fight(1, "Tobias"))
        const { members } = await load()
        expect(members).toHaveLength(3)
        const row = members.find((other) => other.places[0]!.kind === "encounter")!
        expect(row).toMatchObject({ entry: null, sheet: { choice: null } })
        expect(row.doubt!.entries.map((entry) => entry.id).sort()).toEqual([a.id, b.id].sort())
        await run(members)
        expect(await sheets()).toHaveLength(2)
        const still = (await load()).members.find((other) => other.id === row.id)!
        expect(still.sheet.choice).toBeNull()
        const chosen = (await on(still, "update", { entry: b.id })).members.find((other) => other.id === row.id)!
        const own = (await load()).members.find((other) => other.entry?.id === b.id && other.id !== row.id)!
        expect(chosen.sheet.choice).toEqual({ kind: "linked", npcId: own.sheets[0]!.npcId })
    })
    it("escolher o homônimo de um encontro não decide o do outro, que pode ser a outra pessoa", async () => {
        const [a, b] = [await addEntry({ title: "Tobias" }), await addEntry({ title: "Tobias" })]
        for (const { id } of [a, b]) await write("Portão", { ...emptyBlock("npc", "Tobias"), ref: { type: "entry", id }, attitude: "Calado." } as PrepContent)
        const [first, second] = [await write("Portão", fight(1, "Tobias")), await write("Fosso", fight(1, "Tobias"))]
        await run((await load()).members)
        const npcOf = (dto: CastDto, id: string) => dto.members.find((row) => row.entry?.id === id && row.places.some((place) => place.kind === "npc"))!.sheets[0]!.npcId
        const at = (dto: CastDto, blockId: string) => dto.members.find((row) => row.places.some((place) => place.blockId === blockId))!
        const refs = async () => {
            const { blocks } = (await read(script(ONE))) as SessionPrepDto
            return [first, second].map((id) => (blocks.find((row) => row.id === id)!.content as Extract<PrepContent, { kind: "encounter" }>).participants[0]!.ref)
        }
        const choose = async (blockId: string, entry: string) => {
            const dto = await on(at(await load(), blockId), "update", { entry, keep: true })
            await prepare([at(dto, blockId)])
        }
        await choose(first, a.id)
        expect(await refs()).toEqual([{ type: "entry", id: a.id }, null])
        const waiting = at(await load(), second)
        expect(waiting).toMatchObject({ entry: null, sheet: { choice: null } })
        expect(waiting.doubt!.entries.map((entry) => entry.id).sort()).toEqual([a.id, b.id].sort())
        await choose(second, b.id)
        expect(await refs()).toEqual([a.id, b.id].map((id) => ({ type: "entry", id })))
        const dto = await load()
        expect([first, second].map((id) => at(dto, id).sheets[0]!.npcId)).toEqual([npcOf(dto, a.id), npcOf(dto, b.id)])
        expect(await sheets()).toHaveLength(2)
    })
    it("guardar no mundo quem está num encontro não leva o figurante de mesmo nome de outro", async () => {
        await write("Portão", fight(1, "Capitão"))
        await write("Fosso", fight(1, "Capitão"))
        const [first, second] = (await load()).members
        await run([(await on(first!, "update", { keep: true })).members.find((row) => row.id === first!.id)!])
        const after = (await load()).members
        expect(after.find((row) => row.id === first!.id)!.entry).toMatchObject({ name: "Capitão" })
        expect(after.find((row) => row.id === second!.id)).toMatchObject({ entry: null, sheet: { state: "idle" } })
    })
    it("a pessoa que o roteiro cita em vários lugares fica ligada em todos", async () => {
        await write("Portão", guide)
        await write("Portão", { ...guide } as PrepContent)
        await write("Fosso", fight(1, "Mira"))
        const mira = of(await run((await load()).members), "Mira")
        expect(mira.places).toHaveLength(3)
        const { blocks } = (await read(script(ONE))) as SessionPrepDto
        const refs = blocks.flatMap(({ content }) => (content.kind === "npc" ? [content.ref] : content.kind === "encounter" ? content.participants.map((row) => row.ref) : []))
        expect(refs).toEqual(Array(3).fill({ type: "entry", id: mira.entry!.id }))
    })
    describe("o roteiro ligado a outra pessoa em outra aba, antes de preparar", () => {
        const tobias = { ...emptyBlock("npc", "Tobias"), attitude: "Calado." } as PrepContent
        const row = async (blockId: string) => (((await read(script(ONE))) as SessionPrepDto).blocks.find((block) => block.id === blockId)!)
        const refOf = async (blockId: string) => {
            const { content } = await row(blockId)
            return content.kind === "npc" ? content.ref : (content as Extract<PrepContent, { kind: "encounter" }>).participants[0]!.ref
        }
        const linkRow = async (blockId: string, ref: unknown) => {
            const { content, revision } = await row(blockId)
            const fightNow = content as Extract<PrepContent, { kind: "encounter" }>
            await read(script(`${ONE}/blocks/${blockId}`, "POST", { type: "edit", content: { ...fightNow, participants: [{ ...fightNow.participants[0]!, ref }] } }, { rev: revision }))
        }
        const at = (dto: CastDto, blockId: string) => dto.members.find((member) => member.places.some((place) => place.blockId === blockId))!
        const pair = async () => [await addEntry({ title: "Tobias" }), await addEntry({ title: "Tobias" })].map(({ id }) => id) as [string, string]

        it("recusa o preparo sem gravar nada, e depois cada lugar fica com a sua pessoa", async () => {
            const [a, b] = await pair()
            const [own, line] = [await write("Portão", tobias), await write("Fosso", fight(1, "Tobias"))]
            const chosen = at(await on(at(await load(), own), "update", { entry: a }), own)
            expect(chosen.places).toHaveLength(2)
            await linkRow(line, { type: "entry", id: b })
            expect(await prepare([chosen], "none", 409)).toMatchObject({ code: "REVISION_CONFLICT" })
            expect([await refOf(own), await refOf(line)]).toEqual([null, { type: "entry", id: b }])
            expect(await sheets()).toHaveLength(0)
            const now = await load()
            expect([at(now, own).entry?.id, at(now, line).entry?.id]).toEqual([a, b])
            const done = await run(now.members)
            expect([await refOf(own), await refOf(line)]).toEqual([a, b].map((id) => ({ type: "entry", id })))
            expect(new Set([own, line].map((id) => at(done, id).sheets[0]!.npcId)).size).toBe(2)
        })
        it("a escolha antiga não volta a valer na linha que o mestre ligou a outro registro", async () => {
            const [a, b] = await pair()
            const line = await write("Fosso", fight(1, "Tobias"))
            const [first] = (await load()).members
            const chosen = at(await on(first!, "update", { entry: a, keep: true }), line)
            await linkRow(line, { type: "entry", id: b })
            await prepare([chosen], "none", 409)
            const done = await run((await load()).members)
            expect(at(done, line).entry?.id).toBe(b)
            expect(await refOf(line)).toEqual({ type: "entry", id: b })
        })
        it("quem o mestre disse não ser ninguém do mundo passa a ser o registro que ele ligou no roteiro", async () => {
            const [, b] = await pair()
            const line = await write("Fosso", fight(1, "Tobias"))
            const [first] = (await load()).members
            await on(first!, "update", { entry: null, keep: true })
            await linkRow(line, { type: "entry", id: b })
            const before = await JournalEntries.countDocuments({ campaignId: world.id })
            const done = await run((await load()).members)
            expect(at(done, line).entry?.id).toBe(b)
            expect(await refOf(line)).toEqual({ type: "entry", id: b })
            expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(before)
        })
        it("mudar outra coisa do roteiro não atrapalha o preparo", async () => {
            const line = await write("Fosso", fight(1, "Tobias"))
            const own = await write("Portão", tobias)
            const seen = at(await load(), own)
            const { content, revision } = await row(line)
            await read(script(`${ONE}/blocks/${line}`, "POST", { type: "edit", content: { ...content, title: "Cilada" } }, { rev: revision }))
            await prepare([seen])
        })
    })
    it("aplica o controle às fichas já criadas", async () => {
        await catalog()
        await write("Portão", fight(2))
        const goblin = of(await run((await load()).members), "Goblin")
        await on(goblin, "update", { control: { memberId: world.a, permissions: { read: true, edit: false, move: true } } })
        expect((await sheets()).map((row) => [row.controllerMemberId, row.permissions?.move])).toEqual([[world.a, true], [world.a, true]])
    })
    describe("quem controla e sai da campanha", () => {
        const control = (memberId: string) => ({ control: { memberId, permissions: { read: true, edit: true, move: true } } })
        const chosen = async () => {
            await catalog()
            await write("Portão", fight(2))
            await on(of(await load(), "Goblin"), "update", control(world.a))
        }
        const none = { memberId: null, permissions: { read: false, edit: false, move: false } }

        it("não recebe a ficha criada depois, nem quando volta por convite", async () => {
            await chosen()
            await removeMember(world.id, U.A)
            await joinByInvite((await rotateInvite(world.id, U.gm)).token, U.A)
            expect(of(await load(), "Goblin").control).toEqual(none)
            await run((await load()).members)
            expect((await sheets()).map((row) => [row.controllerMemberId ?? null, row.permissions?.edit ?? false])).toEqual([[null, false], [null, false]])
        })

        it("não recebe a ficha mesmo que o preparo já estivesse lido quando ele saiu", async () => {
            await chosen()
            await prepare([of(await load(), "Goblin")])
            // O vínculo acaba sem passar pela saída: só a conferência na hora de criar a ficha segura.
            await MemberModel.updateOne({ _id: world.a }, { $set: { status: "left" } })
            await work()
            expect((await sheets()).map((row) => row.controllerMemberId ?? null)).toEqual([null, null])
        })

        it("não recupera a permissão antiga quando sai e volta enquanto a IA escreve a ficha", async () => {
            await write("Portão", guide)
            await on(of(await load(), "Mira"), "update", control(world.a))
            await prepare([of(await load(), "Mira")])
            writer.generate.mockImplementationOnce(async (request) => {
                await request.dispatch?.()
                await removeMember(world.id, U.A)
                await joinByInvite((await rotateInvite(world.id, U.gm)).token, U.A)
                return { text: JSON.stringify({ sheet: SHEET, origins: [] }) }
            })
            await work()
            expect(await MemberModel.exists({ _id: world.a, status: "joined" })).toBeTruthy()
            expect((await sheets()).map((row) => [row.controllerMemberId ?? null, row.permissions?.read ?? false, row.permissions?.edit ?? false])).toEqual([[null, false, false]])
        })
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

describe("a ficha com dois PV (DND-181)", () => {
    const attributes = { ...SHEET.attributes, constitution: 16 }
    const CROWDED = { ...SHEET, hitPointsFormula: "105 (8d8 + 24)", attributes }
    const fixing = (prompt: string) => prompt.includes("Conflito:")
    /** O pedido do mestre é uma fonte: sem uma que diga o PV, nada é pedido à IA. */
    const say = (guidance: string) => castMembers().updateMany({}, { $set: { "sheet.guidance": guidance } })
    const answers = (formula: string, first: object = CROWDED) => (writer.answer = (prompt) => (fixing(prompt) ? { hitPointsFormula: formula, armorClass: "30" } : { sheet: first, origins: [] }))
    const asked = () => writer.generate.mock.calls.filter(([call]) => fixing(call.prompt)).length
    const mira = async () => of(await load(), "Mira")
    const life = async () => (await sheets()).map((row) => [row.hpCurrent, row.hpMax])
    const again = async () => {
        await read(api(`${ONE}/prepare`, "POST", { ...body([await mira()]), fix: true }), 202)
        await work()
        return mira()
    }
    beforeEach(async () => {
        await write("Portão", guide)
        await load()
        await say("Ela tem 105 pontos de vida.")
        writer.generate.mockClear()
    })

    it("sem fonte que diga o PV, não paga pela correção e guarda os dois valores", async () => {
        await say("")
        answers("14d8 + 42")
        await run((await load()).members)
        expect(await mira()).toMatchObject({ sheet: { state: "ready" }, issues: [{ kind: "life", written: 105, computed: 60 }], fix: { tried: true } })
        expect(asked()).toBe(0)
    })
    it.each(["Mira protege o ogro, que tem 60 PV.", "Mira, 60 PV é a vida do ogro.", "Mira: 60 PV e CA 12 (valores do ogro).", "Mira tem 60 PV e CA 12 (valores do ogro).", "Mira tem 60 PV. Os 60 são do ogro."])("o PV de outra criatura no pedido não paga pela correção nem encerra o conflito: %s", async (text) => {
        await say(text)
        answers("8d8 + 24")
        await run((await load()).members)
        expect(await mira()).toMatchObject({ issues: [{ kind: "life", written: 105, computed: 60 }], fix: { tried: true } })
        expect(asked()).toBe(0)
    })
    it("o PV igual à CA, dito pelo mestre, continua valendo como prova", async () => {
        await say("Mira tem 19 PV e CA 19.")
        answers("3d8 + 6", { ...SHEET, hitPointsFormula: "19 (2d8 + 2)", attributes })
        await run((await load()).members)
        expect(await mira()).toMatchObject({ issues: [], sheets: [{ hp: { max: 19 } }] })
        expect(asked()).toBe(1)
    })
    it.each<[string, string[], number, string?]>([["sozinha, a ficha do livro prova o PV", [], 1], ["a errata em outra fonte mantém o conflito sem pedido à IA", ["Errata: a CA 19 de Mira foi copiada por engano para o campo de PV."], 0], ["a errata com modificador também", ["Errata: a CA 19 (+2) de Mira foi copiada por engano para o campo de PV."], 0], ["a errata em outro parágrafo da mesma fonte também", [], 0, "\n\nDestreza 19\nErrata: o valor acima foi copiado por engano para os PV de Mira."]])("PV igual à CA no livro: %s", async (_, others, paid, tail = "") => {
        const { parts } = await import("@/features/campaigns/models/materials")
        const books = [`Mira\nCA 19\nPV 19 (3d8 + 6)\nFOR 10 (+0)${tail}`, ...others]
        for (const [i, text] of books.entries()) await addMaterial(world.id, `Livro ${i + 1}`, text)
        await parts().updateMany({ campaignId: world.id }, [{ $set: { fold: { $toLower: "$text" } } }])
        await say("")
        answers("3d8 + 6", { ...SHEET, hitPointsFormula: "19 (2d8 + 2)", attributes })
        await run((await load()).members)
        // As duas fontes chegaram à ficha.
        for (const text of books) expect(writer.generate.mock.calls[0]![0].prompt).toContain(text)
        expect(asked()).toBe(paid)
        expect(await mira()).toMatchObject(paid ? { issues: [], sheets: [{ hp: { max: 19 } }] } : { issues: [{ kind: "life", written: 19, computed: 11 }], fix: { tried: true } })
    })
    it("a IA que repete a fórmula não encerra o conflito, na ficha nova nem na pronta", async () => {
        answers("8d8 + 24")
        await run((await load()).members)
        expect(await mira()).toMatchObject({ issues: [{ kind: "life", written: 105, computed: 60 }] })
        expect(await again()).toMatchObject({ issues: [{ kind: "life", written: 105, computed: 60 }], sheets: [{ hp: { max: 60 } }] })
        expect(asked()).toBe(2)
        // Dito pelo mestre que são 60, a mesma fórmula é a certa.
        await say("Ela tem 60 pontos de vida.")
        expect(await again()).toMatchObject({ issues: [], sheets: [{ hp: { max: 60 } }] })
    })
    it("num grupo, uma ficha mexida enquanto a IA responde deixa todas como estavam", async () => {
        await sessionBlocks().deleteMany({})
        await castMembers().deleteMany({})
        await write("Portão", fight(2, "Vigia"))
        await load()
        await say("Cada um tem 105 pontos de vida.")
        answers("20d8 + 60")
        await run((await load()).members)
        const [, second] = of(await load(), "Vigia").sheets
        const before = await castMembers().findOne({})
        writer.answer = () => ({ hitPointsFormula: "14d8 + 42" })
        const generate = writer.generate.getMockImplementation()!
        writer.generate.mockImplementation(async (call) => {
            await editSheet(second!.npcId!, (sheet) => void (sheet.armorClass = "18"))
            return generate(call)
        })
        await read(api(`${ONE}/prepare`, "POST", { ...body((await load()).members), fix: true }), 202)
        await work()
        writer.generate.mockImplementation(generate)
        expect(await life()).toEqual([[60, 60], [60, 60]])
        expect((await sheets()).map((row) => (row.statBlock as { hitPointsFormula: string }).hitPointsFormula)).toEqual(["8d8 + 24", "8d8 + 24"])
        const after = await castMembers().findOne({})
        expect(after!.slots).toEqual(before!.slots)
        expect(after!.fix?.done).toBeUndefined()
        expect(asked()).toBe(2)
    })
    it("Refazer não paga pela correção que a confirmação não mostrou; ela entra na próxima estimativa", async () => {
        answers("14d8 + 42", SHEET)
        await run((await load()).members)
        answers("14d8 + 42")
        writer.generate.mockClear()
        await on(await mira(), "rewrite", { guidance: "Ela tem 105 pontos de vida." })
        await work()
        expect(await mira()).toMatchObject({ sheet: { state: "ready" }, fix: { tried: false } })
        expect((await castMembers().findOne({}))!.issues).toMatchObject([{ kind: "life", written: 105, computed: 60 }])
        expect([writer.generate.mock.calls.length, asked()]).toEqual([1, 0])
    })

    it("a conta que se resolve sozinha não pede nada à IA", async () => {
        answers("nunca", { ...CROWDED, hitPointsFormula: "60 (8d8 + 3)" })
        await run((await load()).members)
        expect(await mira()).toMatchObject({ issues: [], warnings: [] })
        expect((await sheets())[0]).toMatchObject({ hpMax: 60, statBlock: { hitPointsFormula: "8d8 + 24" } })
        expect(asked()).toBe(0)
    })
    it("corrige com um pedido só, que muda só a fórmula", async () => {
        answers("14d8 + 42")
        expect(await read(api(`${ONE}/estimate`, "POST", body((await load()).members)))).toMatchObject({ writes: 1, fixes: 0 })
        await run((await load()).members)
        expect(await mira()).toMatchObject({ issues: [], sheets: [{ hp: { current: 105, max: 105 } }] })
        expect((await sheets())[0]).toMatchObject({ statBlock: { hitPointsFormula: "14d8 + 42", armorClass: SHEET.armorClass } })
        expect(asked()).toBe(1)
    })
    it("recusa um terceiro valor e deixa a decisão com o mestre; outra tentativa só quando ele pede", async () => {
        answers("20d8 + 60")
        await run((await load()).members)
        expect(await mira()).toMatchObject({ sheet: { state: "ready" }, issues: [{ kind: "life", written: 105, computed: 60 }], fix: { available: false, tried: true } })
        expect(await life()).toEqual([[60, 60]])
        await prepare([await mira()], "none", 400)
        expect(asked()).toBe(1)
        answers("14d8 + 42")
        expect(await again()).toMatchObject({ issues: [], sheets: [{ hp: { max: 105 } }] })
        expect(asked()).toBe(2)
        expect(await Npcs.countDocuments({ campaignId: world.id })).toBe(1)
    })
    it("a correção cuja resposta se perdeu não é cobrada de novo, e a ficha sai mesmo assim", async () => {
        answers("14d8 + 42")
        const generate = writer.generate.getMockImplementation()!
        writer.generate.mockImplementation(async (call) => {
            if (!fixing(call.prompt)) return generate(call)
            await call.dispatch?.()
            throw new Error("rede")
        })
        await run((await load()).members)
        writer.generate.mockImplementation(generate)
        expect(await mira()).toMatchObject({ sheet: { state: "ready" }, issues: [{ kind: "life" }], fix: { tried: true } })
        expect(asked()).toBe(1)
        await sweep()
        expect(asked()).toBe(1)
    })
    it("a que o mestre já feriu não é corrigida sozinha, e “Usar 105 PV” guarda o dano e a fórmula", async () => {
        answers("20d8 + 60")
        await run((await load()).members)
        await Npcs.updateOne({ campaignId: world.id }, { hpCurrent: 50 })
        const seen = await mira()
        expect(seen.fix).toEqual({ available: false, tried: false })
        await read(api(`${ONE}/prepare`, "POST", { ...body([seen]), fix: true }), 400)
        expect(asked()).toBe(1)

        await on({ ...seen, revision: seen.revision + 1 }, "life", { use: "written" }, 409)
        audit.mockClear()
        const after = of(await on(seen, "life", { use: "written" }), "Mira")
        expect(after).toMatchObject({ issues: [], sheets: [{ hp: { current: 95, max: 105 } }] })
        expect((await sheets())[0]).toMatchObject({ statBlock: { hitPointsFormula: "8d8 + 24" } })
        expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entidade: "NpcCampanha", antes: { hpMax: 60 } }))
        // Decidido, o pedido repetido não acha o que decidir.
        await on(after, "life", { use: "written" }, 409)
    })
    it("“Usar 60 PV” só encerra a dúvida: a ficha não muda", async () => {
        answers("20d8 + 60")
        await run((await load()).members)
        const before = await sheets()
        expect(of(await on(await mira(), "life", { use: "current" }), "Mira").issues).toEqual([])
        expect(await sheets()).toEqual(before)
    })
    it("em combate, o PV só muda na própria ficha", async () => {
        answers("20d8 + 60")
        await run((await load()).members)
        const npcId = String((await sheets())[0]!._id)
        await Combats.collection.insertOne({ campaignId: world.id, fight: { status: "running", slots: [{ key: `npc:${npcId}` }] } } as never)
        expect((await on(await mira(), "life", { use: "written" }, 409)).code).toBe("SHEET_IN_COMBAT")
        expect(await life()).toEqual([[60, 60]])
        await Combats.deleteMany({})
    })
    it("só o mestre decide", async () => {
        answers("20d8 + 60")
        await run((await load()).members)
        const seen = await mira()
        await read(api(`${ONE}/${seen.id}/life`, "POST", { use: "written" }, { as: U.A, rev: seen.revision }), 403)
        expect(await life()).toEqual([[60, 60]])
    })
    it("um pedido de antes da correção existir não paga por ela", async () => {
        answers("14d8 + 42")
        await prepare((await load()).members)
        await castMembers().updateMany({}, { $unset: { fix: "" } })
        await work()
        expect(await mira()).toMatchObject({ sheet: { state: "ready" }, issues: [{ kind: "life" }], fix: { available: true, tried: false } })
        expect(asked()).toBe(0)
    })
})

describe("retrato", () => {
    it("gera uma imagem para o grupo e põe um arquivo próprio em cada ficha, uma vez só", async () => {
        await catalog()
        await write("Portão", fight(3))
        const goblin = of(await withImage(of(await load(), "Goblin"), {}), "Goblin")
        expect(await read(api(`${ONE}/estimate`, "POST", body([goblin], "generate")))).toMatchObject({ images: 1, generator: true })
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
    it("“Gerar as que faltam” gera só para a criatura sem retrato no catálogo", async () => {
        await catalog("Goblin", { image: "/api/upload?key=monsters/goblin.png" })
        await catalog("Ogro")
        await write("Portão", fight(1))
        await write("Portão", fight(2, "Ogro"))
        const dto = await load()
        expect([of(dto, "Goblin"), of(dto, "Ogro")].map((row) => [row.image.kind, row.image.catalog])).toEqual([["catalog", true], ["none", false]])
        await on(of(dto, "Ogro"), "update", { image: { kind: "catalog", assetId: null, prompt: "" } }, 400)
        expect(await read(api(`${ONE}/estimate`, "POST", body(dto.members, "existing")))).toMatchObject({ images: 0 })
        expect(await read(api(`${ONE}/estimate`, "POST", body(dto.members, "generate")))).toMatchObject({ images: 1 })
        const after = await run(dto.members, "generate")
        expect(image.generate).toHaveBeenCalledTimes(1)
        expect(after.members.map((row) => [row.image.state, row.sheets.every((one) => Boolean(one.image))])).toEqual([["ready", true], ["ready", true]])
    })
    it("o retrato que o mestre tirou em NPCs não volta com uma imagem nova do grupo", async () => {
        await picture("Goblin")
        await catalog()
        await write("Portão", fight(2))
        const done = of(await run([of(await load(), "Goblin")], "existing"), "Goblin")
        const npcId = done.sheets[0]!.npcId!
        await read(npcs(`${npcId}/portrait`, "DELETE", undefined, { rev: (await Npcs.findById(npcId))!.revision }))
        const other = await picture("Outra")
        await run([of(await on(done, "update", { image: { kind: "library", assetId: other, prompt: "" } }), "Goblin")], "existing")
        const [first, second] = await sheets()
        expect(first!.portraitKey).toBeFalsy()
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
        expect(failed).toMatchObject({ sheet: { state: "ready" }, image: { state: "failed", failure: expect.stringContaining("cobrado") }, sheets: [{ state: "ready" }] })
        const before = image.generate.mock.calls.length
        await sweep()
        expect(image.generate).toHaveBeenCalledTimes(before)
        image.fail = null
        await run([failed], "generate")
        expect(image.generate).toHaveBeenCalledTimes(before + 1)
        expect(of(await load(), "Mira").sheets[0]!.image).toBeTruthy()
        expect(await sheets()).toHaveLength(1)
    })
    it("mostra o consumo por etapa e tentativa, e o que saiu sem registro fica como desconhecido", async () => {
        await write("Portão", guide)
        expect(of(await load(), "Mira").spent).toEqual([])
        image.fail = "after"
        const failed = of(await run([of(await withImage(of(await load(), "Mira"), {}), "Mira")], "generate"), "Mira")
        const [sheet, lost] = failed.spent!
        expect(failed.spent).toHaveLength(2)
        expect(sheet).toMatchObject({ stage: "sheet", usd: 0.02, unknown: 0 })
        expect(lost).toMatchObject({ stage: "image", usd: null, unknown: 1 })
        image.fail = null
        const done = of(await run([failed], "generate"), "Mira")
        expect(done.spent!.slice(1)).toMatchObject([{ usd: null, unknown: 1 }, { attempt: lost!.attempt + 1, usd: 0.05, unknown: 0 }])
        // Outra rodada de texto sem preço, e uma cuja resposta não voltou.
        writer.usd = null
        await on(done, "rewrite", { guidance: "Mais forte." })
        await work()
        writer.lost = true
        await on(of(await load(), "Mira"), "rewrite", { guidance: "Mais fraca." })
        await work()
        const rounds = of(await load(), "Mira").spent!.filter((row) => row.stage === "sheet")
        expect(rounds.map((row) => row.usd)).toEqual([0.02, null, null])
        expect(rounds[1]!.unknown).toBe(1)
        expect(rounds[2]!.unknown).toBeGreaterThan(0)
    })
    it("sem conseguir ler o consumo, o elenco abre do mesmo jeito", async () => {
        await write("Portão", guide)
        const broken = vi.spyOn(Jobs, "find").mockImplementationOnce(() => {
            throw new Error("banco")
        })
        expect(of(await load(), "Mira").spent).toBeNull()
        broken.mockRestore()
    })
    it("a espera antiga por cota termina como falha; pedir de novo gera só os que faltam, sem refazer fichas", async () => {
        await catalog()
        await write("Portão", guide)
        await write("Portão", fight(2))
        await Jobs.insertMany(Array.from({ length: 12 }, (_, i) => ({ campaignId: world.id, createdBy: U.gm, memberId: "m", operation: `antes-${i}`, request: "{}", status: "done", counts: true })))
        await run([of(await withImage(of(await load(), "Goblin"), {}), "Goblin")], "generate")
        await run([of(await load(), "Mira")], "none")
        const ready = of(await load(), "Goblin")
        const written = writer.generate.mock.calls.length
        await withImage(of(await load(), "Mira"), {})
        const old = { busy: true, next: Date.now() + 86400000, "image.state": "queued", "image.retryAt": new Date(Date.now() + 86400000) } as never
        await castMembers().updateOne({ campaignId: world.id, name: "Mira" }, { $set: old })
        expect((await releaseImageQuotaWaits()).portraits).toBe(1)
        expect((await releaseImageQuotaWaits()).portraits).toBe(0)
        await work()
        const stopped = of(await load(), "Mira")
        expect(stopped).toMatchObject({ busy: false, sheet: { state: "ready" }, image: { state: "failed", failure: expect.stringContaining("não foi pedido ao provedor") } })
        expect(image.generate).toHaveBeenCalledTimes(1)

        await run([stopped], "generate")
        expect(image.generate).toHaveBeenCalledTimes(2)
        expect(of(await load(), "Mira").sheets[0]!.image).toBeTruthy()
        expect(of(await load(), "Goblin").sheets).toEqual(ready.sheets)
        expect(writer.generate).toHaveBeenCalledTimes(written)
    })
    it("diz se quem falhou foi o provedor, o tamanho da imagem ou o armazenamento, e o novo pedido é outra geração", async () => {
        await write("Portão", guide)
        let mira = of(await withImage(of(await load(), "Mira"), {}), "Mira")
        for (const [fail, message] of [["after", "O provedor de imagens falhou"], ["oversize", "limite de 5 MB"], ["storage", "não pôde ser guardado"]] as const) {
            image.fail = fail
            mira = of(await run([mira], "generate"), "Mira")
            expect(mira.image).toMatchObject({ state: "failed", failure: expect.stringContaining(message) })
            expect(mira.image.failure).toContain("cobrado")
        }
        image.fail = null
        await run([mira], "generate")
        expect(image.generate).toHaveBeenCalledTimes(4)
        expect(of(await load(), "Mira").sheets[0]!.image).toBeTruthy()
    })
    it("limite do provedor tem mensagem própria e só repete quando o mestre pede", async () => {
        await write("Portão", guide)
        image.fail = "limit"
        const failed = of(await run([of(await withImage(of(await load(), "Mira"), {}), "Mira")], "generate"), "Mira")
        expect(failed).toMatchObject({ sheet: { state: "ready" }, image: { state: "failed", failure: expect.stringContaining("limite de uso ou plano") } })
        expect(JSON.stringify(failed)).not.toContain("conta-privada")
        await work()
        expect(image.generate).toHaveBeenCalledTimes(1)
        image.fail = null
        await run([failed], "generate")
        expect(image.generate).toHaveBeenCalledTimes(2)
        expect(of(await load(), "Mira").sheets[0]!.image).toBeTruthy()
    })
})

describe("levar à cena", () => {
    const seen = (...rows: CastMemberDto[]) => rows.map(({ id, revision }) => ({ id, revision }))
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
        const place = () => read(api(`${ONE}/place`, "POST", { sceneId, items: seen(ogre) })) as Promise<{ placed: number; skipped: number; cast: CastDto }>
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
    describe("a linha ligada a um registro quando já tinha uma ficha", () => {
        const line = (dto: CastDto) => dto.members.find((row) => row.listed)!
        const relink = async (blockId: string, entry: string) => {
            const block = ((await read(script(ONE))) as SessionPrepDto).blocks.find((row) => row.id === blockId)!
            const content = block.content as Extract<PrepContent, { kind: "encounter" }>
            await read(script(`${ONE}/blocks/${blockId}`, "POST", { type: "edit", content: { ...content, participants: [{ ...content.participants[0]!, ref: { type: "entry", id: entry } }] } }, { rev: block.revision }))
        }
        /** Registro "Tobias" com a própria ficha, ferida para não ser confundida. */
        const known = async () => {
            const [entry, npc] = [await addEntry({ title: "Tobias" }), await addNpc("Tobias")]
            await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
            await Npcs.updateOne({ _id: npc.id }, { $set: { hpCurrent: 3 } })
            return { entry: entry.id, npc: npc.id }
        }
        const placed = async (dto: CastDto) => {
            const sceneId = await scene()
            await read(api(`${ONE}/place`, "POST", { sceneId, items: seen(line(dto)) }))
            return (await Tokens.find({ sceneId }).lean()).map((row) => String((row.draft as unknown as { npcId: string }).npcId))
        }

        it("usa a ficha do registro, e a de outro NPC escolhida antes fica como estava", async () => {
            const other = await addNpc("Tobias")
            const b = await known()
            const block = await write("Fosso", fight(1, "Tobias"))
            const chosen = line(await on(line(await load()), "update", { sheet: { kind: "linked", npcId: other.id } }))
            expect(chosen.sheets[0]!.npcId).toBe(other.id)
            const untouched = await Npcs.findById(other.id).lean()
            await relink(block, b.entry)
            const dto = await load()
            expect(line(dto)).toMatchObject({ entry: { id: b.entry }, sheet: { choice: { kind: "linked", npcId: b.npc } }, sheets: [{ npcId: b.npc }] })
            expect(await placed(dto)).toEqual([b.npc])
            expect(await Npcs.findById(other.id).lean()).toEqual(untouched)
        })
        it("a confirmação antiga não leva o outro NPC nem os ajustes de token do primeiro", async () => {
            const other = await addNpc("Tobias")
            const b = await known()
            const block = await write("Fosso", fight(1, "Tobias"))
            const chosen = line(await on(line(await load()), "update", { sheet: { kind: "linked", npcId: other.id } }))
            const shown = line(await on(chosen, "update", { token: { name: "Encapuzado", side: 2, hidden: false } }))
            await relink(block, b.entry)
            const sceneId = await scene()
            const place = (row: CastMemberDto, status = 200) => read(api(`${ONE}/place`, "POST", { sceneId, items: seen(row) }), status)
            expect(await place(shown, 409)).toMatchObject({ code: "REVISION_CONFLICT" })
            // Continua recusando depois que o elenco já se atualizou.
            const now = line(await load())
            await place(shown, 409)
            expect(await Tokens.countDocuments({ sceneId })).toBe(0)
            expect(now).toMatchObject({ id: shown.id, token: { name: null, side: null, hidden: true }, sheets: [{ npcId: b.npc }] })
            await place(now)
            expect((await Tokens.find({ sceneId }).lean()).map((row) => row.draft)).toMatchObject([{ npcId: b.npc, name: "Tobias", hidden: true }])
        })
        it("a ficha escolhida que passa a ser de outro registro não vira ficha nova da IA sem outra confirmação", async () => {
            const [b, c] = [await addEntry({ title: "Tobias" }), await addEntry({ title: "Ruivo" })]
            const a = await addNpc("Capitão Ruivo")
            const block = await write("Fosso", fight(1, "Tobias"))
            await on(line(await load()), "update", { sheet: { kind: "linked", npcId: a.id } })
            await relink(block, b.id)
            const confirmed = line(await load())
            expect(await read(api(`${ONE}/estimate`, "POST", { items: seen(confirmed), images: "none" }))).toMatchObject({ sheets: 0, writes: 0, records: 1 })
            await read(link("npc", a.id, { id: c.id, revision: c.revision }), 201)
            writer.generate.mockClear()
            expect(await prepare([confirmed], "none", 409)).toMatchObject({ code: "REVISION_CONFLICT" })
            await work()
            expect(writer.generate).not.toHaveBeenCalled()
            expect((await JournalEntries.findById(b.id).lean())!.draft.subject ?? null).toBeNull()
            expect(await castMembers().countDocuments({ campaignId: world.id, busy: true })).toBe(0)
            expect(await sheets()).toHaveLength(1)
            const now = line(await load())
            expect(now).toMatchObject({ entry: { id: b.id }, sheet: { choice: { kind: "ai" } }, sheets: [{ npcId: null, state: "pending" }] })
            expect(await read(api(`${ONE}/estimate`, "POST", { items: seen(now), images: "none" }))).toMatchObject({ sheets: 1, writes: 1 })
        })
        it("a ficha que o elenco criou para a linha fica guardada fora da lista", async () => {
            const b = await known()
            const block = await write("Fosso", fight(1, "Tobias"))
            const own = line(await run((await load()).members)).sheets[0]!.npcId!
            expect(own).not.toBe(b.npc)
            await relink(block, b.entry)
            const dto = await load()
            expect(line(dto)).toMatchObject({ entry: { id: b.entry }, sheets: [{ npcId: b.npc }] })
            expect(dto.members.filter((row) => !row.listed).map((row) => row.sheets[0]!.npcId)).toEqual([own])
            expect(await placed(dto)).toEqual([b.npc])
            expect((await load()).members.map((row) => row.id).sort()).toEqual(dto.members.map((row) => row.id).sort())
        })
        it("o registro que ganha outra ficha antes do preparo fica com ela, sem perder a da linha", async () => {
            const entry = await addEntry({ title: "Tobias" })
            const block = await write("Fosso", fight(1, "Tobias"))
            const own = line(await run((await load()).members)).sheets[0]!.npcId!
            await relink(block, entry.id)
            const seen = line(await load())
            const npc = await addNpc("Tobias")
            await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
            await prepare([seen], "none", 409)
            const dto = await load()
            expect(line(dto)).toMatchObject({ entry: { id: entry.id }, sheets: [{ npcId: npc.id }] })
            expect(dto.members.filter((row) => !row.listed).map((row) => row.sheets[0]!.npcId)).toEqual([own])
        })
        it.each(["escolhida", "criada"])("registro sem ficha: a %s para a linha continua, e preparar liga as duas", async (kind) => {
            const entry = await addEntry({ title: "Tobias" })
            const block = await write("Fosso", fight(1, "Tobias"))
            const first = await load()
            const before = kind === "criada" ? await run(first.members) : await on(line(first), "update", { sheet: { kind: "linked", npcId: (await addNpc("Tobias")).id } })
            const own = line(before).sheets[0]!.npcId!
            await relink(block, entry.id)
            const dto = await load()
            expect(line(dto)).toMatchObject({ entry: { id: entry.id }, sheets: [{ npcId: own }] })
            await run([line(dto)])
            expect((await JournalEntries.findById(entry.id).lean())!.draft.subject).toMatchObject({ kind: "npc", id: own })
            await prepare([line(await load())], "none", 400)
            await write("Salão", { ...emptyBlock("npc", "Tobias"), ref: { type: "entry", id: entry.id } } as PrepContent, TWO)
            expect((await load(TWO)).members[0]!.sheets[0]!.npcId).toBe(own)
            expect(await sheets()).toHaveLength(1)
        })
    })
    it("quem saiu do roteiro depois da confirmação é conflito, e quem ficou vai à cena no pedido seguinte", async () => {
        const [a, b] = [await addNpc("Tobias"), await addNpc("Ruivo")]
        const block = await write("Portão", fight(1, "Tobias"))
        await write("Fosso", fight(1, "Ruivo"))
        for (const [name, npc] of [["Tobias", a], ["Ruivo", b]] as const) await on(of(await load(), name), "update", { sheet: { kind: "linked", npcId: npc.id } })
        const shown = (await load()).members
        expect(shown).toHaveLength(2)
        const { revision } = ((await read(script(ONE))) as SessionPrepDto).blocks.find((row) => row.id === block)!
        await read(script(`${ONE}/blocks/${block}`, "POST", { type: "remove" }, { rev: revision }))
        const sceneId = await scene()
        expect(await read(api(`${ONE}/place`, "POST", { sceneId, items: seen(...shown) }), 409)).toMatchObject({ code: "REVISION_CONFLICT" })
        expect(await Tokens.countDocuments({ sceneId })).toBe(0)
        const { members } = await load()
        expect(members.map((row) => row.name)).toEqual(["Ruivo"])
        expect(await read(api(`${ONE}/place`, "POST", { sceneId, items: seen(...members) }))).toMatchObject({ placed: 1 })
        expect((await Tokens.find({ sceneId }).lean()).map((row) => row.draft)).toMatchObject([{ npcId: b.id }])
    })
    it("recusa cena de outra campanha e quem ainda não tem ficha", async () => {
        await write("Portão", guide)
        const mira = of(await load(), "Mira")
        await read(api(`${ONE}/place`, "POST", { sceneId: await scene(), items: seen(of(await load(), "Mira")) }), 400)
        await run([mira])
        const foreign = String((await Scenes.create({ campaignId: world.other, createdBy: U.gm, name: "Fora", mapId: "a", mapVersionId: "b", grid: initialGrid, revision: 1 }))._id)
        await read(api(`${ONE}/place`, "POST", { sceneId: foreign, items: seen(of(await load(), "Mira")) }), 400)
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

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())

    it("cada participante tem o seu desfecho, e as fichas contam como criadas ou aproveitadas", async () => {
        await catalog()
        await write("Portão", guide)
        await write("Portão", fight())
        await run((await load()).members)
        expect(preparation("requests_total")).toEqual({ "cast.run/batch": 2 })
        expect(results("cast.run")).toEqual({ ok: 2 })
        expect(preparation("items_total")).toEqual({ "cast/created": 4 })
        fresh()
        await write("Salão", { ...guide } as PrepContent, TWO)
        await load(TWO)
        await load(TWO)
        expect(preparation("items_total")).toEqual({ "cast/reused": 1 })
    })

    it("a ficha que falhou não entra como criada, e a imagem que faltou deixa o preparo parcial", async () => {
        writer.answer = () => ({ sheet: { ...SHEET, attributes: {} } })
        await write("Portão", guide)
        const failed = await run((await load()).members)
        expect(results("cast.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "cast.run/invalid": 1 })
        expect(preparation("items_total")).toEqual({})
        fresh()
        writer.answer = () => ({ sheet: SHEET, origins: [] })
        const mira = of(await withImage(of(failed, "Mira"), {}), "Mira")
        image.fail = "after"
        await run([mira], "generate")
        expect(results("cast.run")).toEqual({ partial: 1 })
        expect(preparation("items_total")).toEqual({ "cast/created": 1 })
    })

    it("a que caiu no meio é retomada, e parar conta como cancelada, uma vez, e não como falha", async () => {
        await write("Portão", guide)
        await prepare((await load()).members)
        await castMembers().updateMany({}, { $set: { claim: "morto", until: 0 } })
        await work()
        expect(preparation("resumes_total")).toEqual({ "cast.run/interrupted": 1 })
        expect(results("cast.run")).toEqual({ ok: 1 })
        fresh()
        await on(of(await load(), "Mira"), "rewrite", { guidance: "" })
        const mira = of(await load(), "Mira")
        await on(mira, "cancel")
        await work()
        expect(results("cast.run")).toEqual({ cancelled: 1 })
        expect(preparation("failures_total")).toEqual({})
    })

    it("conferir a ficha diz se ela ficou como a IA escreveu ou se o mestre a mudou", async () => {
        await write("Portão", guide)
        const mira = of(await run((await load()).members), "Mira")
        await on(mira, "review")
        expect(preparation("suggestions_total")).toEqual({ "cast/accepted": 1 })
        expect(results("cast.approve")).toEqual({ ok: 1 })
        await on(of(await load(), "Mira"), "rewrite", { guidance: "" })
        await work()
        await editSheet(mira.sheets[0]!.npcId!, (sheet) => void (sheet.armorClass = "18"))
        await on(of(await load(), "Mira"), "review")
        expect(preparation("suggestions_total")).toEqual({ "cast/accepted": 1, "cast/adjusted": 1 })
    })

    it("desligada, prepara igual e nada é gravado para ela; ligada, nenhum texto sai", async () => {
        telemetry.configure({ enabled: false })
        await write("Portão", guide)
        await run((await load()).members)
        expect(await sheets()).toHaveLength(1)
        expect((await castMembers().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        await on(of(await load(), "Mira"), "rewrite", { guidance: "" })
        await work()
        expect(results("cast.run")).toEqual({ ok: 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Mira|cripta|${world.id}|${U.gm}`))
    })
})
