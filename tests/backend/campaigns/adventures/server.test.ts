import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { CopyContentDto, CopyPreviewDto } from "@/features/campaigns/adventures/types"
import { idsOf } from "@/features/campaigns/adventures/refs"
import { ATLAS_LIMITS } from "@/features/campaigns/atlas/constants"
import { MATERIAL_LIMITS } from "@/features/campaigns/materials/constants"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { copies, copyOrigins, copyPieces } from "@/features/campaigns/models/adventures"
import { AtlasNodes } from "@/features/campaigns/models/atlas"
import { castMembers } from "@/features/campaigns/models/cast"
import { encounters } from "@/features/campaigns/models/encounters"
import { JournalEntries, JournalVersions } from "@/features/campaigns/models/journal"
import { MapAssets, Maps } from "@/features/campaigns/models/maps"
import { marks, materials, parts, versions, type MaterialDoc, type PartDoc, type VersionDoc } from "@/features/campaigns/models/materials"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Npcs } from "@/features/campaigns/models/preparation"
import { sceneDescriptions } from "@/features/campaigns/models/scene-description"
import { scenePreps, type ScenePrepDoc } from "@/features/campaigns/models/scene-prep"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { recoverCopies } from "@/features/campaigns/server/adventures/recovery"
import { holdCopyWorker } from "@/features/campaigns/server/adventures/wake"
import { sweepCopies } from "@/features/campaigns/server/adventures/worker"
import { filesStage, heavyStage } from "@/features/campaigns/server/adventures/files"
import { finishStage } from "@/features/campaigns/server/adventures/finish"
import { readStage } from "@/features/campaigns/server/adventures/prepare"
import { getCampaignDetail, listMyCampaigns } from "@/features/campaigns/server/dto"
import { removeFiles } from "@/features/campaigns/server/materials/files"
import { LostLease } from "@/features/campaigns/server/structure/job"
import { sceneTokens } from "@/features/campaigns/server/token-scenes"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { add, all, any, P, plan } from "../plan/build"
import { addCharacter, addEntry, addNpc, editEntry, op, party, read, setupWorld, world } from "../world/fixture"
import { audit, publish, state, storage, U } from "../world/mocks"
import { adventure, api, ask, campaign, clear, copy, dump, entriesOf, into, LIVED, only, planOf, request, seed, settle, SPELL, status, titled, type Seeded } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
const access = vi.hoisted(() => ({ blocked: new Set<string>() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("../world/mocks")).U).filter((id) => !access.blocked.has(id)), notifyScenes: vi.fn() }))

let s: Seeded
setupWorld()
beforeEach(async () => {
    holdCopyWorker(true)
    access.blocked.clear()
    storage.copyFile.mockReset().mockResolvedValue(undefined)
    storage.deleteFile.mockReset().mockResolvedValue(undefined)
    await clear()
    s = await seed()
    vi.clearAllMocks()
})
const text = (value: unknown) => JSON.stringify(value)
const preview = (body: object, code = 200) => read(api("preview", "POST", body), code) as Promise<CopyPreviewDto>

describe("aventura já jogada, usada por dois grupos", () => {
    it("guarda só a preparação e abre duas campanhas independentes", async () => {
        const base = await copy(request(adventure()))
        const one = await copy(request(campaign("Mesa de quinta"), { sourceId: base }))
        const two = await copy(request(campaign("Mesa de sábado"), { sourceId: base }))
        const origin = new Set([...idsOf(Object.values(await dump(world.id)).flat().map((row) => row._id)), world.id])
        origin.delete(U.gm)
        for (const id of [base, one, two]) {
            const everything = await dump(id)
            for (const mark of LIVED) expect(text(everything), mark).not.toContain(mark)
            expect([...idsOf(everything)].filter((found) => origin.has(found))).toEqual([])
            for (const name of ["campaign_characters", "campaign_plays", "campaign_journal_notes", "campaign_journal_moments", "campaign_journal_entry_versions", "campaign_plan_versions"]) expect(everything[name], name).toBeUndefined()
            const members = await MemberModel.find({ campaignId: id }).lean()
            expect(members.map((row) => [row.userId, row.role])).toEqual([[U.gm, "owner"]])
        }

        // Numa o vilão vira aliado; na outra o item é entregue. Nenhuma muda a outra.
        const ally = await titled(one, "Duque Varn")
        await JournalEntries.updateOne({ _id: ally._id }, { $set: { "draft.body": "Agora é aliado." } })
        await JournalEntries.updateOne({ campaignId: two, "draft.title": "Cetro" }, { $set: { "draft.details": { holder: String((await titled(two, "Duque Varn"))._id) } } })
        expect((await titled(two, "Duque Varn")).draft.body).toContain("Senhor da ponte")
        expect((await titled(base, "Duque Varn")).draft.body).toContain("Senhor da ponte")
        expect((await titled(one, "Cetro")).draft.details?.holder ?? null).toBeNull()

        await archiveCampaign(one, U.gm)
        expect((await getCampaignDetail(two, U.gm)).status).toBe("active")
        expect((await getCampaignDetail(world.id, U.gm)).status).toBe("active")
    })

    it("devolve ao começo tokens, vida, segredos e o andamento do plano", async () => {
        const id = await copy(request(adventure()))
        const saved = await planOf(id)
        expect(saved.currentNodeId).toBeNull()
        expect(saved.nodes.map((node) => [node.title, node.status, node.entryId])).toEqual(expect.arrayContaining([["Salão", "suggested", null]]))
        expect(saved.houseRules).toBe("Sem ressurreição.")
        const crypt = await titled(id, "Cripta")
        expect(crypt.draft.body).toContain("O duque é um lich.")
        expect(crypt.draft.body).not.toContain("[!revelado")
        expect(crypt).toMatchObject({ publication: null, happened: false, visibility: { mode: "master", memberIds: [] } })
        const goblin = (await Npcs.findOne({ campaignId: id, "statBlock.name": "Goblin" }).lean())!
        expect(goblin).toMatchObject({ hpCurrent: goblin.hpMax, conditions: [], permissions: { read: false, edit: false, move: false } })
        expect(goblin.controllerMemberId).toBeUndefined()
        const tokens = await Tokens.find({ campaignId: id }).lean()
        expect(tokens).toHaveLength(1)
        expect(tokens[0]).toMatchObject({ live: null, draft: { name: "Goblin", npcId: String(goblin._id), position: { x: 100, y: 10 } } })
        const fight = (await encounters().findOne({ campaignId: id }))!
        expect(fight).toMatchObject({ started: null, outcome: null, party: [], units: [{ position: { x: 50, y: 60 } }], alternatives: [{ title: "Fogem pela fenda", minutes: 10, edited: true }] })
        const member = (await castMembers().findOne({ campaignId: id }))!
        expect(fight.units[0]!.key).toBe(`${member._id}:1`)
        expect(member).toMatchObject({ control: { memberId: null }, slots: [{ npcId: String(goblin._id) }] })
    })

    it("publicar a cena de novo depois de mudar só o visual não prepara o token onde o grupo o deixou", async () => {
        const row = (await Tokens.findOne({ sceneId: s.scene, id: s.goblinToken }).lean())!
        // Como a mesa grava hoje: o nome dos campos numa coleção e o que dá para desfazer em outra.
        await TokenOps.deleteMany({ campaignId: world.id })
        const scope = { campaignId: world.id, sceneId: s.scene, version: 1, operation: op() }
        await TableOps.create({ ...scope, actor: U.A, memberId: world.a, signature: "x", sequence: 8, accessVersion: 1, state: "undo", kind: "tokens", revision: 8, created: [], tokenFields: [`${s.goblinToken}:position`] })
        await Changes.create({ ...scope, token: { id: s.goblinToken, before: { ...row.live!, position: { x: 100, y: 10 }, revision: 1 }, after: row.live } })
        await Tokens.updateOne({ _id: row._id }, { $set: { base: row.live, draft: { ...row.live, name: "Goblin chefe", revision: 9 } } })
        await mongoose.connection.transaction((session) => sceneTokens(world.id, s.scene, "activate", s.scene, 12, session, true))
        const live = (await Tokens.findById(row._id).lean())!.live!
        expect(live).toMatchObject({ name: "Goblin chefe", position: { x: 900, y: 900 }, revision: 12 })
        const id = await copy(request(adventure()))
        const saved = (await Tokens.find({ campaignId: id }).lean()).map((token) => token.draft)
        expect(saved.find((token) => token?.name === "Goblin chefe")).toMatchObject({ position: { x: 100, y: 10 } })

        // Sem o que desfazer, o lugar de antes não existe mais: melhor faltar o token do que entregar onde o grupo o deixou.
        await Changes.deleteMany({ campaignId: world.id })
        expect((await preview(request(adventure()))).lost).toBe(1)
        const bare = await copy(request(adventure("Sem histórico")))
        expect((await Tokens.find({ campaignId: bare }).lean()).map((token) => token.draft?.name)).not.toContain("Goblin chefe")
    })

    it("refaz os vínculos e mantém o que é do catálogo", async () => {
        const id = await copy(request(adventure()))
        const [duke, item, crypt] = await Promise.all(["Duque Varn", "Cetro", "Cripta"].map((title) => titled(id, title)))
        expect(item!.draft.body).toBe(`Pertence a [Duque](#diario:${duke!._id}).`)
        expect(item!.draft.catalog).toEqual({ kind: "item", id: SPELL })
        expect(duke!.draft.relations[0]!.entryId).toBe(String(item!._id))
        expect(duke!.draft.refs).toContain(String(item!._id))
        expect(await Npcs.exists({ _id: duke!.draft.subject!.id, campaignId: id })).toBeTruthy()
        const night = (await planOf(id)).nodes.find((node) => node.title === "Noite 1")!
        expect(new Set(night.involved)).toEqual(new Set([String(duke!._id), String(crypt!._id)]))
    })

    it("copia os arquivos para chaves próprias", async () => {
        const id = await copy(request(adventure()))
        const keys = storage.copyFile.mock.calls as unknown as [string, string][]
        expect(keys.map(([from]) => from).sort()).toEqual([`campaigns/${world.id}/maps/a`, `campaigns/${world.id}/maps/t`, expect.stringContaining("/materials/")])
        for (const [, to] of keys) expect(to.startsWith(`campaigns/${id}/`)).toBe(true)
        const asset = (await MapAssets.findOne({ campaignId: id }).lean())!
        const book = (await versions().findOne({ campaignId: id }))!
        expect(keys.map(([, to]) => to).sort()).toEqual([asset.storageKey, asset.thumbnailKey, book.key].sort())
        expect(await parts().countDocuments({ campaignId: id, version: book._id })).toBe(1)
        expect(storage.deleteFile).not.toHaveBeenCalled()
        expect(await copyPieces().countDocuments({})).toBe(0)
    })

    it("a cópia não leva o que a coleta anotou nas rodadas", async () => {
        await scenePreps().insertOne({ _id: P("Salão"), instance: "x", campaignId: world.id, sessionId: P("Noite 1"), createdBy: U.gm, revision: 1, kind: null, origin: { state: "idle", candidates: [] }, source: null, edit: null, name: "Salão", image: { state: "idle", turn: 0 }, review: { state: "idle", findings: [] }, inspection: null, scene: { state: "idle", turn: 0, sceneId: null }, tasks: [], attempts: 0, next: 0, createdAt: 1, updatedAt: 1 } as ScenePrepDoc)
        // As coleções da cópia em que a coleta anota; as outras nunca têm esse campo.
        const marked = ["campaign_material_versions", "campaign_scene_preps", "campaign_session_preps", "campaign_cast_members"]
        for (const name of marked) await mongoose.connection.collection(name).updateMany({ campaignId: { $in: [world.id, new mongoose.Types.ObjectId(world.id)] as never[] } }, { $set: { metered: { round: "MARCA-DA-COLETA", at: 1 } } })
        const origin = await dump(world.id)
        for (const name of marked) expect(text(origin[name]), name).toContain("MARCA-DA-COLETA")

        const saved = await dump(await copy(request(adventure())))
        for (const name of marked) expect(saved[name]?.length, name).toBeGreaterThan(0)
        const carried = Object.entries(saved).flatMap(([name, rows]) => (/MARCA-DA-COLETA|"metered"/.test(text(rows)) ? [name] : []))
        expect(carried).toEqual([])
    })
})

/** Na origem, o Salão pede a Capela, que pede o Salão, ou a Saída, que está em outro capítulo. */
async function withExit() {
    const { nodes } = await planOf(world.id)
    const more = plan(add("Capítulo 1", "chapter"), add("Noite 1", "session", "Capítulo 1"), add("Salão", "scene", "Noite 1"), add("Capela", "scene", "Noite 1", { requires: [all("Salão")] })).nodes.filter((node) => node.title === "Capela").map((node) => ({ ...node, order: 1 }))
    const out = plan(add("Fuga", "chapter"), add("Saída", "scene", "Fuga")).nodes.map((node) => (node.parentId ? node : { ...node, order: 9 }))
    await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: [...nodes.map((node) => (node.id === P("Salão") ? { ...node, requires: [any("Capela", "Saída")] } : node)), ...more, ...out] } })
}
/** Tudo o que a campanha guarda, com as marcas do que veio de outra (o `dump` as deixa de fora). */
const kept = async (campaignId: string) => ({ ...(await dump(campaignId)), origins: await copyOrigins().find({ campaignId }).sort({ _id: 1 }).toArray() })
describe("trazer para uma campanha que já existe", () => {
    it("traz um capítulo e depois outro sem duplicar quem é dos dois", async () => {
        await copy(request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")] }) }))
        const duke = await titled(world.other, "Duque Varn")
        await JournalEntries.updateOne({ _id: duke._id }, { $set: { "draft.body": "Mudou neste grupo." } })
        const body = request(into(world.other), { selection: only({ nodes: [P("Capítulo 2")] }) })
        expect((await preview(body)).reused.map((row) => row.title)).toContain("Duque Varn")
        await copy(body)
        const dukes = (await entriesOf(world.other)).filter((row) => row.draft.title === "Duque Varn")
        expect(dukes).toHaveLength(1)
        expect(dukes[0]!.draft.body).toBe("Mudou neste grupo.")
        expect(await Npcs.countDocuments({ campaignId: world.other, "statBlock.name": "Duque Varn" })).toBe(1)
        const { nodes, paths } = await planOf(world.other)
        expect(nodes.filter((node) => node.kind === "chapter").map((node) => [node.title, node.order])).toEqual([["Capítulo 1", 0], ["Capítulo 2", 1]])
        expect(nodes.find((node) => node.title === "Noite 2")!.involved).toEqual([String(duke._id)])
        expect(paths).toHaveLength(1)
    })

    it("não leva nada do grupo de origem nem mexe no que o destino já tinha", async () => {
        const duke = (await JournalEntries.findById(s.duke).lean())!
        const { title, body, subject, relations } = duke.draft
        await editEntry(s.duke, duke.revision, { title, body, subject, relations, visibility: { mode: "members", memberIds: [world.a] } })
        await AtlasNodes.updateMany({ campaignId: world.id }, { $set: { visibility: { mode: "members", memberIds: [world.a, world.b] } } })
        const heroes = [s.hero, (await addCharacter("HEROI-DO-GRUPO"))._id].map(String)
        await addEntry({ title: "Taverneira", body: "Já morava aqui.", visibility: party }, { campaign: world.other })
        await addNpc("Guarda")
        await Npcs.updateOne({ campaignId: world.id, "statBlock.name": "Guarda" }, { $set: { campaignId: world.other } })
        await CampaignPlans.create({ campaignId: world.other, ...plan(add("Já existia", "chapter")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
        const members = (await MemberModel.find({ campaignId: world.id }).lean()).map((row) => String(row._id))
        // O mestre das duas campanhas é a mesma pessoa: só o id de usuário dele pode aparecer.
        const theirs = [world.id, ...members, U.A, U.B, ...heroes]
        const origin = text(await dump(world.id))
        for (const mark of [...theirs, ...LIVED, '"mode":"members"', '"mode":"party"']) expect(origin, mark).toContain(mark)
        expect((await JournalEntries.findById(s.duke).lean())!.publication).not.toBeNull()
        const before = await dump(world.other)

        await copy(request(into(world.other)))
        const after = await dump(world.other)
        for (const [name, rows] of Object.entries(before)) {
            for (const row of rows) {
                const now = after[name]!.find((other) => other._id === row._id)
                // O plano é um documento só, que recebe os capítulos novos: o que já estava nele continua igual.
                if (name === "campaign_plans") expect(now!.nodes).toEqual(expect.arrayContaining(row.nodes as unknown[]))
                else expect(now, name).toEqual(row)
            }
        }
        const old = new Set(Object.entries(before).flatMap(([name, rows]) => (name === "campaign_plans" ? [] : rows.map((row) => row._id))))
        const added = Object.values(after).flat().filter((row) => !old.has(row._id))
        for (const mark of [...theirs, ...LIVED]) expect(text(added), mark).not.toContain(mark)
        const seen = added.filter((row) => row.visibility)
        expect(seen).toHaveLength(4)
        for (const row of seen) expect(row).toMatchObject({ visibility: { mode: "master", memberIds: [] } })
        for (const row of added) expect(row.publication ?? null).toBeNull()
        for (const name of ["campaign_characters", "campaign_plays", "campaign_journal_notes", "campaign_journal_moments", "campaign_journal_entry_versions"]) expect(after[name], name).toEqual(before[name])

        const goblin = (await Npcs.findOne({ campaignId: world.other, "statBlock.name": "Goblin" }).lean())!
        expect(goblin).toMatchObject({ hpCurrent: goblin.hpMax, conditions: [], permissions: { read: false, edit: false, move: false } })
        expect(await titled(world.other, "Cripta")).toMatchObject({ happened: false })
        expect(await encounters().findOne({ campaignId: world.other })).toMatchObject({ started: null, outcome: null, party: [] })
        expect((await Tokens.find({ campaignId: world.other }).lean()).map((row) => row.live)).toEqual([null])
        const { currentNodeId, nodes } = await planOf(world.other)
        expect(currentNodeId).toBeNull()
        expect(nodes.find((node) => node.title === "Salão")).toMatchObject({ status: "suggested", entryId: null })
    })

    it("atravessa a aventura: a mesma pessoa vinda da base e da campanha é uma só", async () => {
        const base = await copy(request(adventure()))
        await copy(request(into(world.other), { selection: only({ entries: [s.duke] }) }))
        await copy(request(into(world.other), { sourceId: base, selection: only({ nodes: [(await planOf(base)).nodes.find((node) => node.title === "Capítulo 2")!.id] }) }))
        expect((await entriesOf(world.other)).filter((row) => row.draft.title === "Duque Varn")).toHaveLength(1)
    })

    it("leva um encontro sozinho com o que ele precisa, e avisa do resto", async () => {
        const body = request(into(world.other), { selection: only({ nodes: [s.fight] }) })
        const seen = await preview(body)
        expect(seen.counts).toMatchObject({ encounters: 1, npcs: 1, scenes: 1, maps: 1 })
        expect(seen.free).toBeGreaterThan(0)
        await copy(body)
        const { nodes } = await planOf(world.other)
        expect(nodes.map((node) => node.title).sort()).toEqual(["Capítulo 1", "Noite 1", "Salão"])
        expect(await encounters().countDocuments({ campaignId: world.other })).toBe(1)
        expect(await entriesOf(world.other)).toHaveLength(0)
        expect(await castMembers().countDocuments({ campaignId: world.other })).toBe(1)
    })

    it("trazer o capítulo depois de um encontro dele completa a sessão, sem repetir nem desfazer o que mudou", async () => {
        await sceneDescriptions().insertOne({ _id: P("Salão"), campaignId: world.id, createdBy: U.gm, revision: 1, request: { description: "Colunas partidas." }, suggestion: null, job: null, failure: null, createdAt: 1, updatedAt: 1 } as never)
        await copy(request(into(world.other), { selection: only({ nodes: [s.fight] }) }))
        const before = (await encounters().findOne({ campaignId: world.other }))!
        await encounters().updateOne({ _id: before._id }, { $set: { target: "high", "units.0.out": true } })
        await sessionBlocks().updateOne({ campaignId: world.other }, { $set: { "content.title": "Emboscada mudada" } })
        await CampaignPlans.updateOne({ campaignId: world.other, "nodes.title": "Noite 1" }, { $set: { "nodes.$.summary": "Resumo daqui." } })

        const body = request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")] }) })
        const seen = await preview(body)
        expect(seen.filled.map((row) => row.title).sort()).toEqual(["Capítulo 1", "Noite 1", "Salão"])
        expect(seen.counts.encounters).toBeUndefined()
        await copy(body)

        expect(await encounters().find({ campaignId: world.other }).toArray()).toMatchObject([{ _id: before._id, target: "high", units: [{ out: true }] }])
        const blocks = await sessionBlocks().find({ campaignId: world.other }).toArray()
        expect(blocks.map((row) => (row.content as { title: string }).title).sort()).toEqual(["Duque", "Emboscada mudada"])
        const [{ nodes }, duke] = await Promise.all([planOf(world.other), titled(world.other, "Duque Varn")])
        expect(nodes.map((node) => node.title).sort()).toEqual(["Capítulo 1", "Noite 1", "Salão"])
        const night = nodes.find((node) => node.title === "Noite 1")!
        expect(night.summary).toBe("Resumo daqui.")
        expect(night.involved).toContain(String(duke._id))
        const hall = nodes.find((node) => node.title === "Salão")!
        expect(await Scenes.exists({ _id: hall.sceneId!, campaignId: world.other })).toBeTruthy()
        expect(await sceneDescriptions().findOne({ _id: hall.id })).toMatchObject({ campaignId: world.other, request: { description: "Colunas partidas." } })
        expect(await sessionPreps().countDocuments({ campaignId: world.other })).toBe(1)
        expect(await castMembers().countDocuments({ campaignId: world.other })).toBe(1)
        expect(await Npcs.countDocuments({ campaignId: world.other, "statBlock.name": "Goblin" })).toBe(1)

        // Completo, ele não recebe mais nada: tirar alguém daqui não o traz de volta.
        await CampaignPlans.updateOne({ campaignId: world.other, "nodes.title": "Noite 1" }, { $set: { "nodes.$.involved": [] } })
        expect((await preview(body)).filled).toEqual([])
        await copy(body)
        expect((await planOf(world.other)).nodes.find((node) => node.title === "Noite 1")!.involved).toEqual([])
        expect(await sessionBlocks().countDocuments({ campaignId: world.other })).toBe(2)
    })

    it("o pré-requisito que ficou de fora com o encontro chega com o capítulo, sem desfazer o que o mestre mudou", async () => {
        const { nodes } = await planOf(world.id)
        const more = plan(add("Capítulo 1", "chapter"), add("Noite 1", "session", "Capítulo 1"), add("Vestíbulo", "scene", "Noite 1"), add("Capela", "scene", "Noite 1")).nodes.filter((node) => node.kind === "scene").map((node, i) => ({ ...node, order: i + 1 }))
        const needs = [all("Vestíbulo", "Capela"), any("Vestíbulo", "Capela"), all("Capela")]
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: [...nodes.map((node) => (node.id === P("Salão") ? { ...node, requires: needs } : node)), ...more] } })
        await MemberModel.create({ userId: U.gm, campaignId: (await CampaignModel.create({ name: "Terceira", ownerId: U.gm }))._id, role: "owner", primaryColor: "#eeeeee" })
        const third = String((await CampaignModel.findOne({ name: "Terceira" }).sort({ _id: -1 }).lean())!._id)
        const titles = async (id: string) => {
            const rows = (await planOf(id)).nodes
            return rows.find((node) => node.title === "Salão")!.requires.map((group) => [group.mode, ...group.nodeIds.map((need) => rows.find((node) => node.id === need)!.title)])
        }
        for (const id of [world.other, third]) {
            await copy(request(into(id), { selection: only({ nodes: [s.fight, P("Vestíbulo")] }) }))
            expect(await titles(id)).toEqual([["all", "Vestíbulo"], ["any", "Vestíbulo"]])
        }
        // Numa delas o mestre tira o que tinha vindo.
        await CampaignPlans.updateOne({ campaignId: third, "nodes.title": "Salão" }, { $set: { "nodes.$.requires": [] } })
        for (const id of [world.other, third]) await copy(request(into(id), { selection: only({ nodes: [P("Capítulo 1")] }) }))
        expect(await titles(world.other)).toEqual([["all", "Vestíbulo", "Capela"], ["any", "Vestíbulo", "Capela"], ["all", "Capela"]])
        expect(await titles(third)).toEqual([["all", "Capela"], ["all", "Capela"]])
        expect(await copyOrigins().countDocuments({ campaignId: { $in: [world.other, third] }, $or: [{ partial: true }, { requires: { $exists: true } }] })).toBe(0)
    })

    it("completar o capítulo não grava uma volta de pré-requisitos: para, diz quais são e deixa tentar de novo", async () => {
        const { nodes } = await planOf(world.id)
        const more = plan(add("Capítulo 1", "chapter"), add("Noite 1", "session", "Capítulo 1"), add("Vestíbulo", "scene", "Noite 1"), add("Capela", "scene", "Noite 1", { requires: [all("Vestíbulo")] })).nodes.filter((node) => node.kind === "scene").map((node, i) => ({ ...node, order: i + 1 }))
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: [...nodes.map((node) => (node.id === P("Salão") ? { ...node, requires: [all("Capela")] } : node)), ...more] } })
        await copy(request(into(world.other), { selection: only({ nodes: [s.fight, P("Vestíbulo")] }) }))
        const hall = (await planOf(world.other)).nodes.find((node) => node.title === "Salão")!
        const needs = (requires: object[]) => CampaignPlans.updateOne({ campaignId: world.other, "nodes.title": "Vestíbulo" }, { $set: { "nodes.$.requires": requires } })
        await needs([{ mode: "all", nodeIds: [hall.id] }])
        const before = await kept(world.other)

        const { id } = await ask(request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")] }) }))
        await settle()
        const stopped = await status(id)
        expect(stopped).toMatchObject({ state: "failed", failure: { code: "cycle" } })
        for (const name of ["Salão", "Capela", "Vestíbulo"]) expect(stopped.failure!.message).toContain(`“${name}”`)
        expect(text(audit.mock.calls)).not.toContain("Capela")
        expect(await kept(world.other)).toEqual(before)

        await needs([])
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", failure: null })
        expect((await planOf(world.other)).nodes.find((node) => node.id === hall.id)!.requires).toHaveLength(1)
    })

    it("deixar de fora a única saída de uma volta também para a cópia; com ela junto, conclui", async () => {
        await withExit()
        await copy(request(into(world.other), { selection: only({ nodes: [s.fight] }) }))
        const before = await kept(world.other)
        expect(before.origins.filter((row) => row.partial)).not.toHaveLength(0)

        const { id } = await ask(request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")] }) }))
        await settle()
        const stopped = await status(id)
        expect(stopped).toMatchObject({ state: "failed", failure: { code: "cycle" } })
        for (const name of ["Salão", "Capela"]) expect(stopped.failure!.message).toContain(`“${name}”`)
        expect(await kept(world.other)).toEqual(before)

        await copy(request(into(world.other), { selection: only({ nodes: [P("Capítulo 1"), P("Saída")] }) }))
        const rows = (await planOf(world.other)).nodes
        expect(rows.find((node) => node.title === "Salão")!.requires.map((group) => [group.mode, ...group.nodeIds.map((need) => rows.find((node) => node.id === need)!.title)])).toEqual([["any", "Capela", "Saída"]])
    })

    it("o encontro escolhido depois do capítulo é o que já está lá", async () => {
        await copy(request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")] }) }))
        await encounters().updateOne({ campaignId: world.other }, { $set: { target: "low" } })
        await copy(request(into(world.other), { selection: only({ nodes: [s.fight] }) }))
        expect(await encounters().find({ campaignId: world.other }).toArray()).toMatchObject([{ target: "low" }])
        expect(await sessionBlocks().countDocuments({ campaignId: world.other })).toBe(2)
        expect((await planOf(world.other)).nodes).toHaveLength(3)
    })

    it("sem o mapa, a cena da mesa não vai, ninguém aponta para ela e a prévia diz o que fica por preparar", async () => {
        const body = request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")], without: [s.map] }) })
        const seen = await preview(body)
        expect(seen.dropped.map((row) => [row.type, row.title])).toEqual(expect.arrayContaining([["scene", "Salão"]]))
        expect(seen.unplaced.map((row) => row.title).sort()).toEqual(["Emboscada", "Salão"])
        expect(seen.counts.scenes).toBeUndefined()
        await copy(body)
        expect(await Scenes.countDocuments({ campaignId: world.other })).toBe(0)
        expect(await Maps.countDocuments({ campaignId: world.other })).toBe(0)
        expect((await planOf(world.other)).nodes.find((node) => node.title === "Salão")!.sceneId).toBeNull()
        expect((await encounters().findOne({ campaignId: world.other }))!).toMatchObject({ sceneId: null, mapKey: null, units: [{ position: null }] })
        // Nenhum id aponta para algo que não existe.
        const everything = await dump(world.other)
        const here = new Set(Object.values(everything).flat().map((row) => row._id))
        for (const node of await AtlasNodes.find({ campaignId: world.other }).lean()) for (const id of [node.mapId, ...(node.sceneIds ?? [])]) if (id) expect(here.has(String(id))).toBe(true)
    })

    it.each(["materials", "places"] as const)("duas cópias disputam a última vaga (%s): a segunda não passa do teto", async (kind) => {
        const book = { _id: crypto.randomUUID(), file: crypto.randomUUID() }
        const [first] = await materials().find({ campaignId: world.id }).toArray()
        const [file] = await versions().find({ campaignId: world.id }).toArray()
        await materials().insertOne({ ...first!, _id: book._id, title: "Outro livro" } as MaterialDoc)
        await versions().insertOne({ ...file!, _id: book.file, material: book._id, hash: "e".repeat(64), key: `campaigns/${world.id}/materials/${book.file}` } as VersionDoc)
        const tower = (await addEntry({ kind: "location", title: "Torre", body: "Alta." })).id
        await AtlasNodes.create({ campaignId: world.id, entryId: tower, operation: op(), createdBy: U.gm, updatedBy: U.gm, visibility: { mode: "party", memberIds: [] }, revision: 1, order: 1, sceneIds: [] })
        const [collection, limit] = kind === "materials" ? (["campaign_materials", MATERIAL_LIMITS.materials] as const) : (["campaign_atlas_nodes", ATLAS_LIMITS.places] as const)
        await mongoose.connection.collection(collection).insertMany(Array.from({ length: limit - 1 }, () => ({ _id: crypto.randomUUID() as never, campaignId: world.other, entryId: crypto.randomUUID(), operation: op(), createdBy: U.gm })))
        const [one, two] = kind === "materials" ? [only({ materials: [s.material] }), only({ materials: [book._id] })] : [only({ entries: [s.hidden] }), only({ entries: [tower] })]

        // A primeira já separou tudo, com a vaga livre, e espera o armazenamento. A outra passa à frente.
        storage.copyFile.mockRejectedValueOnce(new Error("fora"))
        const slow = await ask(request(into(world.other), { selection: one }))
        await sweepCopies({ schedule: false })
        expect(await status(slow.id)).toMatchObject({ state: "running", stage: "files" })
        const fast = await ask(request(into(world.other), { selection: two }))
        await sweepCopies({ schedule: false })
        expect((await status(fast.id)).state).toBe("ready")
        await settle()
        expect(await status(slow.id)).toMatchObject({ state: "failed", failure: { code: "limit" } })
        expect(await mongoose.connection.collection(collection).countDocuments({ campaignId: world.other })).toBe(limit)
    })

    it("aponta o que falta e o nome igual, e nunca junta por nome", async () => {
        await addEntry({ title: "duque varn" }, { campaign: world.other })
        const seen = await preview(request(into(world.other), { selection: only({ entries: [s.hidden] }) }))
        expect(seen.asText.map((row) => row.title)).toContain("Duque Varn")
        const body = request(into(world.other), { selection: only({ entries: [s.duke], without: [s.item] }) })
        expect((await preview(body)).sameNames.map((row) => row.title)).toEqual(["Duque Varn"])
        await copy(body)
        expect((await entriesOf(world.other)).filter((row) => /duque varn/i.test(row.draft.title))).toHaveLength(2)
        await copy(request(into(world.other), { selection: only({ entries: [s.hidden], without: [s.duke, s.item] }) }))
        expect((await titled(world.other, "Cripta")).draft.body).toContain("Onde vive ")
    })
})

describe("versão original", () => {
    it("usa o texto de antes do jogo, ou o de agora quando o mestre pede", async () => {
        const before = (await JournalEntries.findById(s.duke).lean())!
        await JournalVersions.create({ campaignId: world.id, entryId: s.duke, version: 1, snapshot: { ...before.draft, body: "Como era antes.", kind: "npc" }, visibility: before.visibility, publishedBy: U.gm, publishedAt: before.createdAt })
        await JournalEntries.collection.updateOne({ _id: before._id }, { $set: { "draft.body": "Mudou com o jogo.", updatedAt: new Date(Date.now() + 60_000) } })
        const body = request(adventure(), { version: "original" })
        expect((await preview(body)).changed).toMatchObject([{ title: "Duque Varn", lost: false, usesCurrent: false }])
        expect((await titled(await copy(body), "Duque Varn")).draft.body).toBe("Como era antes.")
        expect((await titled(await copy({ ...body, current: [s.duke] }), "Duque Varn")).draft.body).toBe("Mudou com o jogo.")
    })

    it("sem plano original, explica e recusa", async () => {
        const content = (await read(api(`sources/${world.other}?version=original`))) as CopyContentDto
        expect(content.originalMissing).toMatch(/plano original/)
        expect((await ask(request(adventure(), { sourceId: world.other, version: "original" }), op(), 409)).code).toBe("NO_ORIGINAL")
    })
})

describe("segundo grupo", () => {
    it("desloca os níveis dos capítulos e guarda o grupo previsto", async () => {
        const target = campaign("Nível alto", { size: 5, level: 18, difficulty: "high" })
        expect((await preview(request(target))).levels.map((row) => row.to)).toEqual([{ from: 18, to: 19 }, { from: 20, to: 20 }])
        const id = await copy(request(target))
        expect((await planOf(id)).nodes.filter((node) => node.kind === "chapter").map((node) => node.levels)).toEqual([{ from: 18, to: 19 }, { from: 20, to: 20 }])
        expect((await planOf(world.id)).nodes.find((node) => node.title === "Capítulo 1")!.levels).toEqual({ from: 3, to: 4 })
        const group = await read(api(`party/${id}`))
        expect(group).toMatchObject({ expected: { size: 5, level: 18 }, heroes: [], total: 1, items: [{ title: "Emboscada", enemies: 1, goal: "high" }] })
        expect((await read(api(`party/${id}`, "PUT", { party: { size: 1, level: 1, difficulty: "low" } }))).expected).toEqual({ size: 1, level: 1, difficulty: "low" })
    })
})

describe("interrupção e retomada", () => {
    const nothing = async (id: string) => {
        expect(Object.keys(await dump(id))).toEqual([])
        expect(await CampaignModel.exists({ _id: id })).toBeNull()
    }

    it("repetir o pedido devolve a mesma cópia", async () => {
        const operation = op()
        const [a, b] = await Promise.all([ask(request(adventure()), operation), ask(request(adventure()), operation)])
        expect(a!.id).toBe(b!.id)
        await settle()
        expect((await ask(request(adventure()), operation)).id).toBe(a!.id)
        await settle()
        expect(await copies().countDocuments({})).toBe(1)
        expect(await CampaignModel.countDocuments({ copiedFrom: world.id })).toBe(1)
    })

    it("o armazenamento falha no meio: nada aparece, e a retomada aproveita o que já foi", async () => {
        storage.copyFile.mockResolvedValueOnce(undefined).mockRejectedValue(new Error("fora"))
        const { id } = await ask(request(adventure()))
        for (let i = 0; i < 5; i++) await settle()
        const failed = await status(id)
        expect(failed).toMatchObject({ state: "failed", failure: { code: "storage" } })
        expect(await CampaignModel.exists({ _id: failed.target.id })).toBeNull()
        storage.copyFile.mockReset().mockResolvedValue(undefined)
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect((await status(id)).state).toBe("ready")
        expect(storage.copyFile.mock.calls.length).toBeLessThan(3)
        expect(await entriesOf(failed.target.id)).toHaveLength(3)
    })

    it.each(["o armazenamento falha", "o mestre para"])("%s com um arquivo em trânsito: a limpeza espera ele chegar", async (why) => {
        let arrive = () => {}
        storage.copyFile.mockImplementationOnce(() => new Promise<undefined>((done) => (arrive = () => done(undefined))))
        if (why === "o armazenamento falha") storage.copyFile.mockRejectedValueOnce(Object.assign(new Error("fora"), { name: "NoSuchKey" }))
        const { id } = await ask(request(adventure()))
        const pass = sweepCopies({ schedule: false })
        await vi.waitFor(() => expect(storage.copyFile.mock.calls.length).toBeGreaterThan(1))
        if (why === "o mestre para") await read(api(`copies/${id}/cancel`, "POST"))
        const { claim, until } = (await copies().findOne({ _id: id }))!
        expect([claim, (until ?? 0) > Date.now()]).toEqual([expect.any(String), true])
        expect(storage.deleteFile).not.toHaveBeenCalled()
        const [, late] = storage.copyFile.mock.calls[0] as unknown as [string, string]
        arrive()
        await pass
        await settle()
        expect(storage.deleteFile.mock.calls.map((call) => (call as unknown[])[0])).toContain(late)
        expect(await copyPieces().countDocuments({ copyId: id })).toBe(0)
    })

    /** O processo morre no meio de uma gravação: a posse fica com ele até vencer, e nada mais dele chega ao banco. */
    const die = async (id: string) => {
        await copies().updateOne({ _id: id }, { $set: { claim: "processo que caiu", until: Date.now() + 60_000 } })
        throw new Error("o processo caiu")
    }
    const dieAt = (name: string, id: string) => vi.spyOn(mongoose.connection.collection(name), "bulkWrite").mockImplementationOnce(() => die(id) as never)
    const resume = async (id: string) => {
        await copies().updateOne({ _id: id }, { $set: { until: 0, next: 0 } })
        expect(await recoverCopies()).toBe(1)
        await vi.waitFor(async () => expect((await status(id)).state).toBe("ready"))
    }
    const CRASHES: Record<"read" | "files" | "heavy" | "finish", (id: string) => unknown> = {
        read: (id) => dieAt("campaign_copy_docs", id),
        files: (id) => storage.copyFile.mockResolvedValueOnce(undefined).mockImplementationOnce(() => die(id)),
        heavy: (id) => dieAt("campaign_material_marks", id),
        // Os documentos já estão gravados; a campanha ainda não.
        finish: (id) => dieAt("campaign_copy_origins", id),
    }

    it.each(["read", "files", "heavy", "finish"] as const)("o servidor cai na etapa %s e a cópia termina uma vez só", async (stage) => {
        const whole = await dump(await copy(request(adventure())))
        storage.copyFile.mockClear()
        const { id, target } = await ask(request(adventure("De novo")))
        CRASHES[stage](id)
        await settle()
        expect((await copies().findOne({ _id: id }))!).toMatchObject({ state: "running", stage, claim: "processo que caiu" })
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        expect((await listMyCampaigns(U.gm)).some((row) => row.id === target.id)).toBe(false)
        await resume(id)
        const count = (rows: object) => Object.fromEntries(Object.entries(rows).map(([name, docs]) => [name, (docs as unknown[]).length]))
        const after = await dump(target.id)
        expect(count(after)).toEqual(count(whole))
        expect(new Set(storage.copyFile.mock.calls.map((call) => (call as unknown[])[1])).size).toBe(3)
    })

    it("o servidor cai ao gravar numa campanha que já existe: nada entra pela metade", async () => {
        await CampaignPlans.create({ campaignId: world.other, ...plan(add("Já existia", "chapter")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
        const { id } = await ask(request(into(world.other)))
        CRASHES.finish(id)
        await settle()
        expect(Object.keys(await dump(world.other)).filter((name) => !["campaign_members", "campaign_material_parts", "campaign_material_marks"].includes(name))).toEqual(["campaign_plans"])
        expect(await entriesOf(world.other)).toHaveLength(0)
        expect((await planOf(world.other)).nodes.map((node) => node.title)).toEqual(["Já existia"])
        await resume(id)
        expect(await entriesOf(world.other)).toHaveLength(3)
        expect((await planOf(world.other)).nodes.filter((node) => node.kind === "chapter").map((node) => node.title)).toEqual(["Já existia", "Capítulo 1", "Capítulo 2"])
    })

    describe("separada pela versão anterior do servidor, que não guardava o que já era impossível na origem", () => {
        /** Os arquivos já chegaram quando o servidor é trocado. */
        const separated = async (set: object, stage: "heavy" | "finish" = "heavy") => {
            await withExit()
            await copy(request(into(world.other), { selection: only({ nodes: [s.fight] }) }))
            const before = await kept(world.other)
            const { id } = await ask(request(into(world.other), { selection: only({ nodes: [P("Capítulo 1")], materials: [s.material] }) }))
            CRASHES[stage](id)
            await settle()
            await copies().updateOne({ _id: id, state: "running", stage }, { $unset: { "plan.impossible": 1, claim: 1, until: 1 }, $set: set })
            expect((await copies().findOne({ _id: id }))!.plan).not.toHaveProperty("impossible")
            expect(await copyPieces().countDocuments({ copyId: id, type: "file", done: true })).toBeGreaterThan(0)
            storage.copyFile.mockClear()
            return { id, before }
        }

        it("ao retomar, separa de novo e diz quais itens formam a volta", async () => {
            const { id, before } = await separated({ next: 0 })
            await settle()
            const stopped = await status(id)
            expect(stopped).toMatchObject({ state: "failed", failure: { code: "cycle" } })
            for (const name of ["Salão", "Capela"]) expect(stopped.failure!.message).toContain(`“${name}”`)
            expect(await kept(world.other)).toEqual(before)
            expect(storage.copyFile).not.toHaveBeenCalled()
        })

        it("parada com erro interno ao concluir, tentar de novo enxerga a origem já corrigida e não repete arquivos", async () => {
            const { id } = await separated({ state: "failed", failure: "internal", stage: "finish", attempts: 5, dirty: true, next: Date.now() + 3600_000 })
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Capela") }, { $set: { "nodes.$.requires": [] } })
            await read(api(`copies/${id}/retry`, "POST"))
            await settle()
            expect(await status(id)).toMatchObject({ state: "ready", failure: null })
            expect((await planOf(world.other)).nodes.find((node) => node.title === "Capela")!.requires).toEqual([])
            expect(storage.copyFile).not.toHaveBeenCalled()
            for (const rows of [parts(), marks()]) expect(await rows.countDocuments({ campaignId: world.other })).toBe(await rows.countDocuments({ campaignId: world.id }))
        })

        it("o material excluído da origem nesse meio-tempo não deixa páginas nem marcas no destino", async () => {
            await parts().insertOne({ _id: "de outro material:1", campaignId: world.other, version: "de outro material", n: 1 } as unknown as PartDoc)
            const { id } = await separated({ next: 0 }, "finish")
            for (const rows of [parts(), marks()]) expect(await rows.countDocuments({ campaignId: world.other, version: { $ne: "de outro material" } })).toBeGreaterThan(0)
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Capela") }, { $set: { "nodes.$.requires": [] } })
            for (const rows of [materials(), versions(), parts(), marks()]) await rows.deleteMany({ campaignId: world.id })
            await settle()
            expect(await status(id)).toMatchObject({ state: "ready", failure: null })
            await settle()
            expect((await copies().findOne({ _id: id }))!.dirty).toBe(false)
            expect((await planOf(world.other)).nodes.map((node) => node.title)).toContain("Capela")
            expect(await versions().countDocuments({ campaignId: world.other })).toBe(0)
            expect((await parts().find({ campaignId: world.other }).toArray()).map((row) => row.version)).toEqual(["de outro material"])
            expect(await marks().countDocuments({ campaignId: world.other })).toBe(0)
        })
    })

    describe("quem perdeu a posse volta no meio de uma exclusão, depois de outro concluir", () => {
        /** Suspende a primeira exclusão nesta coleção. O servidor desfaz sozinho a transação que ficou parada. */
        const suspend = (name: string, method: "deleteMany" | "deleteOne" | "bulkWrite" = "deleteMany") => {
            const rows = mongoose.connection.collection(name)
            const real = rows[method].bind(rows) as (what: unknown, options?: object) => Promise<never>
            let wake = () => {}
            const gate = new Promise<void>((done) => (wake = done))
            const stopped = new Promise<void>((reached) => {
                vi.spyOn(rows, method as "deleteMany").mockImplementationOnce(async (filter, options) => {
                    if (options?.session) await mongoose.connection.db!.admin().command({ killSessions: [options.session.id] })
                    reached()
                    await gate
                    return real(filter, options)
                })
            })
            return { stopped, wake: () => wake() }
        }
        const book = () => ask(request(into(world.other), { selection: only({ materials: [s.material] }) }))
        const take = async (id: string, claim: string) => (await copies().findOneAndUpdate({ _id: id }, { $set: { claim, until: Date.now() + 60_000 } }, { returnDocument: "after" }))!
        const whole = async () => {
            for (const rows of [parts(), marks()]) {
                const there = await rows.countDocuments({ campaignId: world.other })
                expect(there).toBeGreaterThan(0)
                expect(there).toBe(await rows.countDocuments({ campaignId: world.id }))
            }
            expect(await versions().countDocuments({ campaignId: world.other })).toBe(1)
        }

        /** A cópia falhou, a limpeza parou no meio, o mestre tentou de novo e outra passada concluiu. */
        const retried = async (id: string) => {
            await copies().updateOne({ _id: id }, { $set: { until: 0 } })
            await read(api(`copies/${id}/retry`, "POST"))
            const job = { copy: await take(id, "nova"), signal: new AbortController().signal }
            for (const stage of [readStage, filesStage, heavyStage, finishStage]) await stage(job)
            expect(await status(id)).toMatchObject({ state: "ready" })
        }
        const fail = async (id: string) => {
            CRASHES.finish(id)
            await settle()
            await copies().updateOne({ _id: id }, { $set: { state: "failed", failure: "changed", dirty: true, until: 0 } })
        }

        it("ao separar de novo, as páginas e as marcas ficam", async () => {
            const { id } = await book()
            CRASHES.finish(id)
            await settle()
            await copies().updateOne({ _id: id }, { $set: { stage: "read" } })
            const { stopped, wake } = suspend("campaign_material_marks")
            const late = expect(readStage({ copy: await take(id, "antiga"), signal: new AbortController().signal })).rejects.toBeInstanceOf(LostLease)
            await stopped
            await copies().updateOne({ _id: id }, { $set: { until: 0 } })
            await settle()
            expect(await status(id)).toMatchObject({ state: "ready" })
            await whole()
            wake()
            await late
            await whole()
        })

        it("ao limpar uma cópia que falhou e que o mestre retomou, as páginas e as marcas ficam", async () => {
            const { id } = await book()
            await fail(id)
            const { stopped, wake } = suspend("campaign_material_marks")
            const late = settle()
            await stopped
            await retried(id)
            await whole()
            wake()
            await late
            await whole()
        })

        it("ao limpar uma campanha nova que o mestre retomou e já editou, o plano e as marcas de origem ficam", async () => {
            const { id, target } = await ask(request(campaign("Mesa nova")))
            await fail(id)
            const { stopped, wake } = suspend("campaign_plans", "deleteOne")
            const late = settle()
            await stopped
            await retried(id)
            await CampaignPlans.updateOne({ campaignId: target.id, "nodes.title": "Salão" }, { $set: { "nodes.$.title": "Salão reformado" }, $inc: { revision: 1 } })
            const before = await kept(target.id)
            expect(before.origins).not.toHaveLength(0)
            wake()
            await late
            expect((await planOf(target.id)).nodes.map((node) => node.title)).toContain("Salão reformado")
            expect(await kept(target.id)).toEqual(before)
            expect(await status(id)).toMatchObject({ state: "ready" })
        })

        it("ao limpar uma campanha nova, o registro do Diário que o mestre já editou fica", async () => {
            const { id, target } = await ask(request(campaign("Mesa nova")))
            await fail(id)
            const { stopped, wake } = suspend("campaign_journal_entries")
            const late = settle()
            await stopped
            await retried(id)
            const [entry] = await entriesOf(target.id)
            await JournalEntries.updateOne({ _id: entry!._id }, { $set: { "draft.title": "Nome novo" } })
            const before = await kept(target.id)
            wake()
            await late
            expect((await entriesOf(target.id)).map((row) => row.draft.title)).toContain("Nome novo")
            expect(await kept(target.id)).toEqual(before)
        })

        it.each([
            ["o plano", "campaign_plans", "deleteOne"],
            ["o Diário", "campaign_journal_entries", "bulkWrite"],
        ] as const)("ao concluir uma campanha nova que outra passada já concluiu, %s que o mestre editou fica", async (_what, name, method) => {
            const { id, target } = await ask(request(campaign("Mesa nova")))
            const first = { copy: await take(id, "antiga"), signal: new AbortController().signal }
            for (const stage of [readStage, filesStage, heavyStage]) await stage(first)
            const { stopped, wake } = suspend(name, method)
            const late = expect(finishStage(first)).rejects.toBeInstanceOf(LostLease)
            await stopped
            await copies().updateOne({ _id: id }, { $set: { until: 0 } })
            await settle()
            expect(await status(id)).toMatchObject({ state: "ready" })
            await CampaignPlans.updateOne({ campaignId: target.id, "nodes.title": "Salão" }, { $set: { "nodes.$.title": "Salão reformado" }, $inc: { revision: 1 } })
            await JournalEntries.updateMany({ campaignId: target.id }, { $set: { "draft.title": "Nome novo" } })
            const before = await kept(target.id)
            wake()
            await late
            expect((await planOf(target.id)).nodes.map((node) => node.title)).toContain("Salão reformado")
            expect(await kept(target.id)).toEqual(before)
        })

        describe("com uma exclusão de arquivo que só chega depois ao armazenamento", () => {
            const bucket = new Set<string>()
            beforeEach(() => {
                bucket.clear()
                storage.copyFile.mockImplementation((async (_from: string, to: string) => void bucket.add(to)) as never)
                storage.deleteFile.mockImplementation((async (key: string) => void bucket.delete(key)) as never)
            })
            /** As próximas exclusões param antes de chegar ao armazenamento. */
            const hang = (times: number) => {
                let wake = () => {}
                const gate = new Promise<void>((done) => (wake = done))
                const keys: string[] = []
                for (let i = 0; i < times; i++)
                    storage.deleteFile.mockImplementationOnce((async (key: string) => {
                        keys.push(key)
                        await gate
                        bucket.delete(key)
                    }) as never)
                return { keys, wake: () => wake() }
            }
            const published = async (campaignId: string) => {
                const assets = await MapAssets.find({ campaignId }).lean()
                const books = await versions().find({ campaignId }).toArray()
                const cover = (await CampaignModel.findById(campaignId).lean())!.coverKey
                return [...assets.flatMap((row) => [row.storageKey, row.thumbnailKey]), ...books.map((row) => row.key), ...(cover ? [cover] : [])]
            }

            it("ao limpar uma cópia que o mestre retomou, os arquivos publicados ficam", async () => {
                await CampaignModel.updateOne({ _id: world.id }, { $set: { coverKey: `campaigns/${world.id}/capa`, coverUrl: "/capa" } })
                const { id, target } = await ask(request(adventure()))
                await fail(id)
                const { keys, wake } = hang(4)
                const late = settle()
                await vi.waitFor(() => expect(keys).toHaveLength(4))
                await retried(id)
                const now = await published(target.id)
                expect(now).toHaveLength(4)
                wake()
                await late
                expect([...bucket].sort()).toEqual([...now].sort())
                expect((await CampaignModel.findById(target.id).lean())!.coverUrl).toContain(now.at(-1)!.split("/").at(-1))
                // Excluído depois, o material leva o arquivo dele, na chave que ficou.
                const book = (await versions().findOne({ campaignId: target.id }))!
                await removeFiles(book)
                expect(bucket.has(book.key)).toBe(false)
            })

            it("ao separar de novo, o arquivo que saiu e voltou para a cópia fica", async () => {
                const { id, target } = await ask(request(adventure()))
                CRASHES.finish(id)
                await settle()
                const pieces = await copyPieces().find({ copyId: id, type: "file" }).toArray()
                const saved = (await versions().findOne({ campaignId: world.id }))!
                await versions().deleteOne({ _id: saved._id })
                await copies().updateOne({ _id: id }, { $set: { stage: "read" } })
                const { keys, wake } = hang(1)
                const late = expect(readStage({ copy: await take(id, "antiga"), signal: new AbortController().signal })).rejects.toBeInstanceOf(LostLease)
                await vi.waitFor(() => expect(keys).toHaveLength(1))
                await versions().insertOne(saved)
                await copies().updateOne({ _id: id }, { $set: { until: 0 } })
                storage.copyFile.mockClear()
                await settle()
                expect(await status(id)).toMatchObject({ state: "ready" })
                const now = await published(target.id)
                expect(now).toHaveLength(pieces.length)
                expect(storage.copyFile).toHaveBeenCalledTimes(1)
                wake()
                await late
                expect([...bucket].sort()).toEqual([...now].sort())
            })
        })
    })

    it("parar apaga só o que era da cópia", async () => {
        const before = text(await dump(world.id))
        storage.copyFile.mockRejectedValue(new Error("fora"))
        const { id, target } = await ask(request(adventure()))
        await settle()
        await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        await nothing(target.id)
        expect(await copyPieces().countDocuments({})).toBe(0)
        for (const [key] of storage.deleteFile.mock.calls as unknown as [string][]) expect(key.startsWith(`campaigns/${target.id}/`)).toBe(true)
        expect(text(await dump(world.id))).toBe(before)
    })

    it("arquivar o destino ou perder o acesso no meio impede a conclusão", async () => {
        const before = text((await dump(world.other)).campaign_journal_entries ?? [])
        storage.copyFile.mockImplementationOnce(async () => void (await CampaignModel.updateOne({ _id: world.other }, { $set: { status: "archived" } })))
        const { id } = await ask(request(into(world.other)))
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", failure: { code: "access" } })
        expect(text((await dump(world.other)).campaign_journal_entries ?? [])).toBe(before)

        storage.copyFile.mockImplementationOnce(async () => void access.blocked.add(U.gm))
        const other = await ask(request(adventure()))
        await settle()
        expect(await status(other.id)).toMatchObject({ state: "failed", failure: { code: "access" } })
        await settle()
        await nothing(other.target.id)
    })
})

describe("quem pode", () => {
    it("jogador e estranho não descobrem nada, nem a aventura", async () => {
        const base = await copy(request(adventure()))
        for (const path of [`sources/${world.id}`, `sources/${base}`, `party/${base}`]) {
            const res = await api(path, "GET", undefined, { as: U.A })
            expect([403, 404]).toContain(res.status)
            expect(await res.text()).not.toMatch(/Varn|Cripta|Ravenloft/)
        }
        for (const target of [adventure(), into(world.other)]) expect([403, 404]).toContain((await api("copies", "POST", request(target), { as: U.A })).status)
        expect(await read(api("sources", "GET", undefined, { as: U.A }))).toEqual([])
        expect(await read(api("copies", "GET", undefined, { as: U.A }))).toEqual([])
        expect((await listMyCampaigns(U.A)).some((row) => row.id === base || row.kind === "adventure")).toBe(false)
        const mine = (await copies().findOne({}))!._id
        expect((await api(`copies/${mine}/cancel`, "POST", undefined, { as: U.A })).status).toBe(404)
        state.user = U.gm
        state.realUserId = U.admin
        expect((await api("sources")).status).toBe(404)
    })

    it("avisa só o mestre, e a auditoria não leva nome nem texto", async () => {
        await copy(request(adventure("Nome da base")))
        const events = publish.mock.calls.filter(([, name]) => name === "campaigns.copies.changed")
        expect(events.length).toBeGreaterThan(0)
        for (const [channels, , data] of events) {
            expect(channels).toEqual([expect.stringContaining(U.gm)])
            expect(Object.keys(data as object)).toEqual(["copyId"])
        }
        const rows = audit.mock.calls.filter(([row]) => (row as { entidade: string }).entidade === "CopiaPreparacao")
        expect(rows).toHaveLength(2)
        expect(text(rows)).not.toMatch(/Nome da base|Varn|Cripta/)
    })

    it("a lista mostra a origem e as campanhas criadas só para o dono", async () => {
        const base = await copy(request(adventure()))
        const id = await copy(request(campaign("Mesa nova"), { sourceId: base }))
        await MemberModel.create({ campaignId: id, userId: U.A, role: "player", primaryColor: "#eeeeee" })
        const list = await listMyCampaigns(U.gm)
        expect(list.find((row) => row.id === base)).toMatchObject({ kind: "adventure", adventure: { levels: { from: 3, to: 6 }, chapters: 2, sessions: 2, created: [{ id, name: "Mesa nova" }] } })
        expect(list.find((row) => row.id === id)!.origin).toEqual({ id: base, name: "Base da cripta" })
        expect((await getCampaignDetail(id, U.A)).origin).toBeUndefined()
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(fresh)
    const long = () => ({ round: 1, at: Date.now() - 600_000 })
    const spent = () => preparation("operation_duration_seconds_sum", "adventure.run")[""] ?? 0
    const fail = async () => {
        storage.copyFile.mockRejectedValue(new Error("fora"))
        const { id } = await ask(request(adventure()))
        await settle()
        expect(results("adventure.run")).toEqual({})
        for (let i = 0; i < 4; i++) await settle()
        expect((await status(id)).state).toBe("failed")
        return id
    }

    it("guardar, começar e trazer são pedidos diferentes, e cada cópia tem um desfecho", async () => {
        const base = await copy(request(adventure()))
        const made = (await copies().findOne({}))!
        expect(preparation("items_total")).toEqual({ "adventure/created": Object.values(made.counts).reduce((sum, amount) => sum + amount, 0) })
        await copy(request(campaign("Mesa nova"), { sourceId: base }))
        await copy(request(into(world.other)))
        expect([results("adventure.save"), results("adventure.start"), results("adventure.run")]).toEqual([{ ok: 1 }, { ok: 1 }, { ok: 3 }])
    })

    it("repetir o pedido não conta de novo, e a espera é separada da execução", async () => {
        const operation = op()
        for (let i = 0; i < 2; i++) await ask(request(adventure()), operation)
        await sweepCopies({ schedule: false })
        await ask(request(adventure()), operation)
        expect([results("adventure.save"), results("adventure.run")]).toEqual([{ ok: 1 }, { ok: 1 }])
        expect(preparation("wait_seconds_count")).toEqual({ "adventure.run": 1 })
        expect(preparation("operation_duration_seconds_count", "adventure.run")).toEqual({ "": 1 })
        expect(preparation("resumes_total")).toEqual({})
    })

    it("a que caiu no meio é retomada e tem um só desfecho, contado desde o início", async () => {
        const { id } = await ask(request(adventure()))
        await copies().updateOne({ _id: id }, { $set: { claim: "morto", until: Date.now() - 1, metered: long() } })
        await settle()
        expect(results("adventure.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "adventure.run/interrupted": 1 })
        expect(spent()).toBeGreaterThanOrEqual(600)
    })

    it("só a última tentativa é falha, e dispensar a que falhou não é outro desfecho", async () => {
        const id = await fail()
        expect(results("adventure.run")).toEqual({ error: 1 })
        await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        expect(results("adventure.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "adventure.run/internal": 1 })
        expect(preparation("items_total")).toEqual({})
    })

    it("tentar de novo é outra medição, sem o tempo da anterior", async () => {
        const id = await fail()
        await copies().updateOne({ _id: id }, { $set: { metered: long() } })
        storage.copyFile.mockReset().mockResolvedValue(undefined)
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect(results("adventure.run")).toEqual({ error: 1, ok: 1 })
        // Continuar a que falhou não é outro pedido.
        expect(preparation("requests_total")).toEqual({ "adventure.run/one": 1 })
        expect(preparation("resumes_total")["adventure.run/master"]).toBe(1)
        expect(spent()).toBeLessThan(600)
    })

    it("parar conta uma vez, e perder o acesso é recusa, não defeito", async () => {
        const { id } = await ask(request(adventure()))
        for (let i = 0; i < 2; i++) await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        expect(results("adventure.run")).toEqual({ cancelled: 1 })
        storage.copyFile.mockImplementationOnce(async () => void access.blocked.add(U.gm))
        await ask(request(adventure()))
        await settle()
        expect(results("adventure.run")).toEqual({ cancelled: 1, refused: 1 })
    })

    it("desligada, nada é gravado para ela; ligada, nenhum nome sai", async () => {
        telemetry.configure({ enabled: false })
        await copy(request(adventure()))
        expect((await copies().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        await copy(request(adventure("Nome da base")))
        expect(telemetry.render()).not.toMatch(new RegExp(`Nome da base|Varn|Cripta|${world.id}|${U.gm}`))
    })
})
