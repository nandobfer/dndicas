import { randomUUID } from "node:crypto"
import mongoose, { Types } from "mongoose"
import { expect } from "vitest"
import type { CopyRequest } from "@/features/campaigns/adventures/schema"
import type { CopyDto } from "@/features/campaigns/adventures/types"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { copies } from "@/features/campaigns/models/adventures"
import { AtlasNodes } from "@/features/campaigns/models/atlas"
import { castMembers, type CastMemberDoc } from "@/features/campaigns/models/cast"
import { encounters } from "@/features/campaigns/models/encounters"
import { JournalEntries, type JournalEntryDoc } from "@/features/campaigns/models/journal"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { marks, materials, parts, versions, type VersionDoc } from "@/features/campaigns/models/materials"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { adventureRoute } from "@/features/campaigns/server/adventures/route"
import { sweepCopies } from "@/features/campaigns/server/adventures/worker"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { Token } from "@/features/campaigns/tokens/schema"
import { add, connect, P, plan } from "../plan/build"
import { addCharacter, addEntry, addNpc, caller, op, party, read, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

/** Uma aventura preparada e já jogada por um grupo, com marcas únicas em tudo o que é dele. */
export const api = caller("adventures", adventureRoute as unknown as Handler)
export const LIVED = ["SEGREDO-DESCOBERTO", "NOTA-PESSOAL", "MOMENTO-VIVIDO", "HEROI-DO-GRUPO"]
export const SPELL = "b00000000000000000000077"

export const all = { all: true, nodes: [], entries: [], scenes: [], maps: [], materials: [], without: [] }
export const only = (over: object) => ({ ...all, all: false, ...over })
export const request = (target: CopyRequest["target"], over: Partial<CopyRequest> = {}): CopyRequest => ({ sourceId: world.id, version: "prepared", selection: all, target, current: [], ...over })
export const adventure = (name = "Base da cripta") => ({ kind: "adventure" as const, name })
export const campaign = (name: string, group: object | null = null) => ({ kind: "campaign" as const, name, party: group as never })
export const into = (campaignId: string) => ({ kind: "existing" as const, campaignId })

export const ask = (body: CopyRequest, operation = op(), status = 202, as = U.gm) => read(api("copies", "POST", body, { operation, as }), status) as Promise<CopyDto & { code: string }>
export const status = (id: string) => read(api(`copies/${id}`)) as Promise<CopyDto>
export const settle = async () => {
    await copies().updateMany({}, { $set: { next: 0 } })
    await sweepCopies({ schedule: false })
}
export async function copy(body: CopyRequest) {
    const { id } = await ask(body)
    await settle()
    const done = await status(id)
    expect(done.failure).toBeNull()
    expect(done.state).toBe("ready")
    return done.target.id
}

const token = (id: string, name: string, x: number, over: object): Token => ({ id, name, layer: "creatures", hidden: false, locked: false, size: { width: 1, height: 1 }, rotation: 0, flipX: false, circle: true, ring: 0, position: { x, y: 10 }, order: 0, revision: 1, framing: { offsetX: 0, offsetY: 0, scale: 1 }, ...over }) as Token

export interface Seeded {
    duke: string
    hidden: string
    item: string
    dukeSheet: string
    goblin: string
    hero: string
    map: string
    scene: string
    material: string
    fight: string
    guide: string
    played: string
    goblinToken: string
}

export async function clear() {
    const names = (await mongoose.connection.db!.listCollections().toArray()).map((row) => row.name).filter((name) => name.startsWith("campaign_") && name !== "campaign_members")
    await Promise.all(names.map((name) => mongoose.connection.collection(name).deleteMany({})))
}

export async function seed(): Promise<Seeded> {
    const common = { campaignId: world.id, operation: op(), createdBy: U.gm }
    const duke = (await addEntry({ title: "Duque Varn", body: "Senhor da ponte. Conhece a magia antiga." })).id
    const item = (await addEntry({ kind: "item", title: "Cetro", body: `Pertence a [Duque](#diario:${duke}).`, details: undefined })).id
    const hidden = (await addEntry({ kind: "location", title: "Cripta", body: `Onde vive [Varn](#diario:${duke}).\n\n> [!segredo]\n> O duque é um lich.` })).id
    const dukeSheet = (await addNpc("Duque Varn")).id
    const goblin = (await addNpc("Goblin")).id
    const hero = (await addCharacter("HEROI-DO-GRUPO"))._id
    await JournalEntries.updateOne({ _id: duke }, { $set: { "draft.subject": { kind: "npc", id: dukeSheet }, "draft.relations": [{ entryId: item, label: "possui", id: randomUUID() }] } })
    await JournalEntries.updateOne({ _id: item }, { $set: { "draft.catalog": { kind: "item", id: SPELL } } })

    const asset = await MapAssets.create({ ...common, width: 64, height: 64, size: 10, state: "ready", storageKey: `campaigns/${world.id}/maps/a`, thumbnailKey: `campaigns/${world.id}/maps/t`, mimeType: "image/png" })
    const map = await Maps.create({ ...common, status: "active", name: "Cripta", currentVersionId: "x", revision: 1 })
    const version = await MapVersions.create({ ...common, command: "upload", mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    await Maps.updateOne({ _id: map._id }, { $set: { currentVersionId: String(version._id) } })
    const scene = String((await Scenes.create({ ...common, name: "Salão", mapId: String(map._id), mapVersionId: String(version._id), grid: initialGrid, revision: 1, tokenRevision: 1 }))._id)
    await AtlasNodes.create({ ...common, entryId: hidden, visibility: { mode: "party", memberIds: [] }, revision: 3, updatedBy: U.gm, order: 0, sceneIds: [scene], mapId: String(map._id), masterVersionId: String(version._id) })

    const material = randomUUID()
    const file = randomUUID()
    await materials().insertOne({ _id: material, campaignId: world.id, createdBy: U.gm, title: "Livro da cripta", folder: "", category: "other", categoryBy: "auto", priority: "normal", priorityBy: "auto", current: 1, latest: 1, revision: 1, createdAt: 1, updatedAt: 1 } as never)
    await versions().insertOne({ _id: file, instance: "x", campaignId: world.id, createdBy: U.gm, material, version: 1, folder: "", batch: randomUUID(), kind: "pdf", mime: "application/pdf", name: "livro.pdf", size: 500, hash: "f".repeat(64), key: `campaigns/${world.id}/materials/${file}`, origin: "file", state: "ready", phase: "finish", total: 1, counts: {}, pending: { pages: 0, seconds: 0 }, skipped: [], attempts: 0, next: 0, createdAt: 1, updatedAt: 1 } as unknown as VersionDoc)
    await parts().insertOne({ _id: `${file}:1`, campaignId: world.id, version: file, n: 1, kind: "page", label: "1", text: "A cripta.", fold: "a cripta.", names: [], headings: [], tables: [], state: "done", attempts: 0, next: 0, updatedAt: 1 } as never)
    await marks().insertOne({ _id: `${file}:0`, campaignId: world.id, version: file, order: 0 } as never)

    const content = plan(
        add("Capítulo 1", "chapter", null, { levels: { from: 3, to: 4 } }),
        add("Noite 1", "session", "Capítulo 1", { involved: [duke, hidden] }),
        add("Salão", "scene", "Noite 1", { summary: "O salão do duque." }),
        add("Capítulo 2", "chapter", null, { levels: { from: 5, to: 6 } }),
        add("Noite 2", "session", "Capítulo 2", { involved: [duke] }),
        connect("Capítulo 1", "Capítulo 2"),
    )
    content.nodes = content.nodes.map((node) => (node.id === P("Salão") ? { ...node, sceneId: scene, status: "completed" as never, entryId: item } : node))
    content.currentNodeId = P("Capítulo 2")
    await CampaignPlanVersions.create({ campaignId: world.id, version: 1, kind: "original", name: "", content: { ...content, currentNodeId: null }, createdBy: U.gm, createdAt: new Date() })
    await CampaignPlans.create({ campaignId: world.id, ...content, revision: 4, lastVersion: 1, originalVersion: 1, houseRules: "Sem ressurreição.", editedAt: new Date(), updatedBy: U.gm })

    const [fight, guide] = [randomUUID(), randomUUID()]
    const row = randomUUID()
    const block = (id: string, value: PrepContent, order: number) => ({ _id: id, campaignId: world.id, sessionId: P("Noite 1"), sceneId: P("Salão"), order, content: value, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 2, updatedAt: 1 })
    await sessionPreps().insertOne({ _id: P("Noite 1"), campaignId: world.id, instance: "x", ownerId: U.gm, config: { scopes: [{ materialId: material }], guidance: "HEROI-DO-GRUPO quer vingança" }, state: "ready", revision: 9, generation: 2, round: 0, batch: "", waits: [], alone: [], context: { party: "HEROI-DO-GRUPO" }, wrote: [], progress: { stage: "scope", done: 1, total: 1 }, gaps: [], trimmed: 0, attempts: 0, next: 0, startedAt: 1, updatedAt: 1, lastVersion: 0 } as never)
    await sessionBlocks().insertMany([
        block(fight, { ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id: row, name: "Goblin", ref: null, count: 1, role: "" }] } as PrepContent, 0),
        block(guide, { ...emptyBlock("npc", "Duque"), ref: { type: "entry", id: duke } } as PrepContent, 1),
        { ...block(randomUUID(), { ...emptyBlock("recap", "Antes"), text: "MOMENTO-VIVIDO" } as PrepContent, 0), sceneId: null },
    ] as never)
    const member = randomUUID()
    await castMembers().insertOne({
        _id: member, campaignId: world.id, instance: "x", ownerId: U.gm, sessionId: P("Noite 1"), key: `row:${row}`, name: "Goblin", ref: null, person: false, among: [], places: [{ blockId: fight, rowId: row, sceneId: P("Salão"), kind: "encounter" }], order: 0, listed: true, scripted: 1, count: null, entryId: null, keep: false, doubt: null, chosen: false, other: false,
        slots: [{ n: 1, attempt: 1, npcId: goblin, state: "ready", pictured: null, base: 1 }], hp: "average", sheet: { choice: { kind: "linked", npcId: goblin }, guidance: "", task: null, state: "done", failure: null }, image: { kind: "none", chosen: false, assetId: null, prompt: "", attempt: 0, state: "idle", failure: null }, token: { name: null, side: null, hidden: false },
        control: { memberId: world.a, permissions: { read: true, edit: true, move: true } }, written: null, trace: [], warnings: [], suggestion: null, review: false, revision: 5, round: 0, busy: false, attempts: 0, next: 0, updatedAt: 1,
    } as unknown as CastMemberDoc)
    await encounters().insertOne({
        _id: fight, campaignId: world.id, sessionId: P("Noite 1"), target: "moderate", terrain: "neutral", initiative: "each", sceneId: scene, mapKey: `${map._id}:${version._id}`, units: [{ key: `${member}:1`, name: "Goblin", out: false, waveId: null, side: null, hidden: null, position: { x: 50, y: 60 } }], party: [{ characterId: hero, out: false, position: null }], areas: [], waves: [], revision: 7,
        alternatives: [{ id: randomUUID(), kind: "retreat", title: "Fogem pela fenda", condition: "Metade caiu", how: "", consequences: "", minutes: 10, waveId: null, origin: "ai", edited: true }],
        started: { combat: randomUUID(), joined: false, at: new Date(), npcs: [goblin] }, outcome: { kind: "won", note: "MOMENTO-VIVIDO", at: new Date() }, runs: [], updatedAt: 1,
    } as never)

    // O que o grupo viveu
    const start = Date.now() + 1000
    const played = randomUUID()
    await plays().insertOne({ _id: played, campaignId: world.id, sessionId: P("Noite 1"), title: "Noite 1", chapter: "", status: "closed", versions: [], recordings: [], operations: [], revision: 1, startedAt: start, endedAt: start + 1, createdBy: U.gm, current: null, scenes: [], clues: [] } as never)
    const [goblinToken, heroToken, born] = [randomUUID(), randomUUID(), randomUUID()]
    const placed = token(goblinToken, "Goblin", 100, { kind: "npc", npcId: goblin })
    await Tokens.create([
        { campaignId: world.id, sceneId: scene, id: goblinToken, live: { ...placed, position: { x: 900, y: 900 }, revision: 8 } },
        { campaignId: world.id, sceneId: scene, id: heroToken, live: token(heroToken, "HEROI-DO-GRUPO", 5, { kind: "character", characterId: hero, revision: 7 }) },
        { campaignId: world.id, sceneId: scene, id: born, live: token(born, "MOMENTO-VIVIDO", 5, { kind: "pseudo", revision: 9 }) },
    ])
    const moved = (sequence: number, change: object) => ({ campaignId: world.id, sceneId: scene, actor: U.gm, draft: false, operation: randomUUID(), command: "", sequence, state: "undo", changes: [change] })
    await TokenOps.create([moved(8, { id: goblinToken, before: placed, after: { ...placed, position: { x: 900, y: 900 }, revision: 8 } }), moved(9, { id: born, before: null, after: token(born, "x", 5, { kind: "pseudo", revision: 9 }) })] as never)
    await Npcs.updateOne({ _id: goblin }, { $set: { hpCurrent: 0, conditions: ["Caído"], controllerMemberId: world.a, permissions: { read: true, edit: true, move: true } } })
    await JournalEntries.updateOne({ _id: hidden }, { $set: { "draft.body": `Onde vive [Varn](#diario:${duke}).\n\n> [!revelado:abc123]\n> O duque é um lich.`, happened: true, visibility: party, publication: { title: "SEGREDO-DESCOBERTO", body: "SEGREDO-DESCOBERTO", kind: "location", version: 1, publishedAt: new Date() } } })
    await mongoose.connection.collection("campaign_journal_notes").insertOne({ campaignId: world.id, memberId: world.a, userId: U.A, title: "NOTA-PESSOAL", body: "NOTA-PESSOAL", operation: op() })
    await mongoose.connection.collection("campaign_journal_moments").insertOne({ campaignId: world.id, memberId: world.a, text: "MOMENTO-VIVIDO" })
    return { duke, hidden, item, dukeSheet, goblin, hero, map: String(map._id), scene, material, fight, guide, played, goblinToken }
}

/** Tudo o que uma campanha tem no banco, por coleção. */
export async function dump(campaignId: string) {
    const names = (await mongoose.connection.db!.listCollections().toArray()).map((row) => row.name).filter((name) => name.startsWith("campaign_") && !name.startsWith("campaign_cop"))
    const rows = await Promise.all(names.map(async (name) => [name, await mongoose.connection.collection(name).find({ campaignId: { $in: [campaignId, new Types.ObjectId(campaignId)] as never[] } }).toArray()] as const))
    return Object.fromEntries(rows.filter(([, docs]) => docs.length).map(([name, docs]) => [name, docs.map((doc) => JSON.parse(JSON.stringify(doc)) as Record<string, unknown> & { _id: string })]))
}
export const planOf = async (campaignId: string) => (await CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>())!
export const entriesOf = (campaignId: string) => JournalEntries.find({ campaignId, deletedAt: null }).lean<JournalEntryDoc[]>()
export const titled = async (campaignId: string, title: string) => (await entriesOf(campaignId)).find((row) => row.draft.title === title)!
