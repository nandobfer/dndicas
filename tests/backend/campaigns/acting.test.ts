import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Tokens } from "@/features/campaigns/models/tokens"
import { MASTER_ACTOR_NAME, resolveActing } from "@/features/campaigns/server/acting"
import { newToken, type Origin, type Token } from "@/features/campaigns/tokens/schema"
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async (ids: string[]) => new Map(ids.map((id) => [id, { name: `Conta ${id}` }])) }))

let db: MongoMemoryReplSet
const oid = () => String(new mongoose.Types.ObjectId())
const scope = { campaignId: "", sceneId: "" }
const player = { memberId: oid(), userId: "p", owner: false },
    master = { memberId: oid(), userId: "gm", owner: true }
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(() => {
    scope.campaignId = oid()
    scope.sceneId = oid()
})
async function token(
    { kind, name, characterId, npcId, ...patch }: { kind: string; name: string; characterId?: string; npcId?: string } & Partial<Token>,
    sceneId = scope.sceneId,
) {
    const origin = (kind === "character" ? { kind, name, characterId } : kind === "npc" ? { kind, name, npcId } : { kind, name }) as Origin
    const live = { ...newToken(origin, oid(), 1, { x: 0, y: 0 }, 1), ...patch }
    await Tokens.create({ campaignId: scope.campaignId, sceneId, id: live.id, live })
    return live.id
}
async function character(memberId: string, name: string, createdAt = new Date()) {
    const _id = new mongoose.Types.ObjectId()
    await Characters.collection.insertOne({ _id, campaignId: scope.campaignId, memberId, active: true, sheet: { name }, createdAt, operation: String(_id) })
    return String(_id)
}
async function npc(permissions: Record<string, boolean>, controllerMemberId = player.memberId) {
    const _id = new mongoose.Types.ObjectId()
    await Npcs.collection.insertOne({ _id, campaignId: scope.campaignId, active: true, controllerMemberId, permissions, operation: String(_id) })
    return String(_id)
}

it("mestre sem token ou com token não público age como `mestre`; token público dá o nome", async () => {
    expect(MASTER_ACTOR_NAME).toBe("mestre")
    expect(await resolveActing(scope, master)).toBe("mestre")
    const wolf = await token({ kind: "npc", npcId: await npc({}), name: "Lobo" })
    expect(await resolveActing(scope, master, wolf)).toBe("Lobo")
    for (const hidden of [{ hidden: true }, { layer: "master" as const }]) {
        const id = await token({ kind: "npc", npcId: await npc({}), name: "Oculto", ...hidden })
        expect(await resolveActing(scope, master, id)).toBe("mestre")
    }
    const light = await token({ kind: "pseudo", name: "Luz invisível" })
    expect(await resolveActing(scope, master, light)).toBe("mestre")
    expect(await resolveActing(scope, master, oid())).toBe("mestre")
})

it("jogador age pelo próprio personagem sem seleção, com o próprio token ou com NPC sem controle", async () => {
    const char = await character(player.memberId, "Aria (ficha)")
    expect(await resolveActing(scope, player)).toBe("Aria (ficha)")
    const own = await token({ kind: "character", characterId: char, name: "Aria" })
    expect(await resolveActing(scope, player)).toBe("Aria")
    expect(await resolveActing(scope, player, own)).toBe("Aria")
    const watched = await token({ kind: "npc", npcId: await npc({ read: true }), name: "Guarda" })
    expect(await resolveActing(scope, player, watched)).toBe("Aria")
    const foreign = await token({ kind: "npc", npcId: await npc({ move: true }, oid()), name: "Alheio" })
    expect(await resolveActing(scope, player, foreign)).toBe("Aria")
    const other = await token({ kind: "character", characterId: await character(oid(), "Bran"), name: "Bran" })
    expect(await resolveActing(scope, player, other)).toBe("Aria")
})

it("jogador assume o nome de NPC delegado com movimento, inclusive travado, mas não de token oculto", async () => {
    await character(player.memberId, "Aria")
    const horse = await token({ kind: "npc", npcId: await npc({ move: true }), name: "Cavalo", locked: true })
    expect(await resolveActing(scope, player, horse)).toBe("Cavalo")
    const hidden = await token({ kind: "npc", npcId: await npc({ move: true }), name: "Espião", hidden: true })
    expect(await resolveActing(scope, player, hidden)).toBe("Aria")
})

it("com vários personagens usa o que tem token na cena, senão o mais antigo; sem personagem, a conta", async () => {
    expect(await resolveActing(scope, player)).toBe("Conta p")
    await character(player.memberId, "Antigo", new Date("2026-01-01"))
    const recent = await character(player.memberId, "Recente", new Date("2026-06-01"))
    expect(await resolveActing(scope, player)).toBe("Antigo")
    await token({ kind: "character", characterId: recent, name: "Recente na cena" }, oid())
    expect(await resolveActing(scope, player)).toBe("Antigo")
    await token({ kind: "character", characterId: recent, name: "Recente na cena" })
    expect(await resolveActing(scope, player)).toBe("Recente na cena")
})
