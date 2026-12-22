import mongoose from "mongoose"
import { describe, expect, it, vi } from "vitest"
import { MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Npcs } from "@/features/campaigns/models/preparation"
import { addEntry, addNpc, journal, op, prep, publishEntry, read, setupWorld, world } from "./fixture"
import { audit, publish, state, U } from "./mocks"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

const PLAYER_READS = ["summary", "entries", "entries?kind=clue,secret,npc", "timeline", "gallery", "search?q=ireena", "search?q=vampiro"]
const seen = async (user: string) => (await Promise.all(PLAYER_READS.map(async (path) => (await journal(path, "GET", undefined, { as: user })).text()))).join("\n")

describe("central só do mestre", () => {
    it("recusa jogador, ex-membro, administrador com `*` e simulação de usuário em toda rota", async () => {
        const entry = await addEntry({ kind: "secret", title: "Ireena é Tatyana" })
        const npc = await addNpc("Izek")
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        const calls = [(as: string) => prep("links", "POST", { subject: { kind: "npc", id: npc.id } }, { as }), ...["overview", "records", `records/${entry.id}`, "unlinked", "matches?name=ireena"].map((path) => (as: string) => prep(path, "GET", undefined, { as }))]
        for (const [user, status] of [[U.A, 403], [U.B, 404], [U.admin, 404]] as const) {
            state.permissions = user === U.admin ? ["*"] : ["campaigns.play"]
            for (const run of calls) {
                const res = await run(user)
                expect(res.status).toBe(status)
                expect(await res.text()).not.toMatch(/Ireena|Izek/)
            }
        }
        state.realUserId = U.admin
        expect((await prep("overview")).status).toBe(404)
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
    })

    it("responde sem cache e fecha o que não existe", async () => {
        expect((await prep("overview")).headers.get("Cache-Control")).toBe("private, no-store")
        expect((await prep("outra")).status).toBe(404)
        expect((await prep("records/xyz")).status).toBe(404)
        expect((await prep("overview", "POST", {})).status).toBe(404)
        expect((await prep("links", "POST", { subject: { kind: "npc", id: "1" } }, { operation: op() })).status).toBe(400)
    })
})

describe("revelação seletiva", () => {
    it("pista e segredo não deixam rastro até a publicação, que chega só a quem foi escolhido", async () => {
        const monster = await mongoose.connection.collection("monsters").insertOne({ name: "Vampiro ancestral", status: "active" })
        const npc = await addEntry({ title: "O Conde", body: "Vive no castelo.", catalog: { kind: "monster", id: String(monster.insertedId) }, visibility: { mode: "party", memberIds: [] } })
        await publishEntry(npc.id, npc.revision)
        const secret = await addEntry({ kind: "secret", title: "Ireena é Tatyana", relations: [{ entryId: npc.id, label: "amada de" }] })
        const clue = await addEntry({ kind: "clue", title: "Retrato de Ireena", visibility: { mode: "members", memberIds: [world.a] } })
        // Nasce "Só mestre": publicar assim não revela nada.
        await publishEntry(secret.id, secret.revision)

        for (const user of [U.A, U.B]) expect(await seen(user)).not.toMatch(/Ireena|Tatyana|catalog|Vampiro ancestral/)
        expect((await read(journal("summary", "GET", undefined, { as: U.A }))).counts).toMatchObject({ clue: 0, secret: 0, npc: 1 })

        await publishEntry(clue.id, clue.revision)
        expect(await seen(U.A)).toContain("Retrato de Ireena")
        expect(await seen(U.A)).not.toMatch(/Tatyana|catalog|Vampiro ancestral/)
        expect(await seen(U.B)).not.toMatch(/Ireena/)
        const detail = await (await journal(`entries/${npc.id}`, "GET", undefined, { as: U.A })).text()
        expect(detail).not.toMatch(/catalog|amada de|Tatyana/)
        expect((await JournalEntries.findById(npc.id).lean())!.publication).not.toHaveProperty("catalog")
        // Eventos e auditoria levam só ids.
        expect(JSON.stringify([publish.mock.calls, audit.mock.calls])).not.toMatch(/Ireena|Tatyana|Vampiro/)
    })

    it("publicar um registro com outro nome não revela a ficha vinculada", async () => {
        const duke = await addNpc("Duque Varn")
        const entry = await addEntry({ title: "O Encapuzado", body: "Vigia a ponte.", subject: { kind: "npc", id: duke.id }, visibility: { mode: "party", memberIds: [] } })
        await publishEntry(entry.id, entry.revision)
        const text = `${await seen(U.A)}\n${await (await journal(`entries/${entry.id}`, "GET", undefined, { as: U.A })).text()}`
        expect(text).toContain("O Encapuzado")
        expect(text).not.toMatch(new RegExp(`Varn|${duke.id}`))
        expect((await read(journal(`entries/${entry.id}`))).subject).toMatchObject({ id: duke.id, name: "Duque Varn" })
    })

    it("o vínculo não deixa sinal para o jogador: só o retrato, quando existe", async () => {
        const [plain, drawn] = [await addNpc("Duque Varn"), await addNpc("Baronesa")]
        await Npcs.updateOne({ _id: drawn.id }, { $set: { portraitKey: "npc/baronesa" } })
        const visibility = { mode: "party", memberIds: [] }
        // Uma pista sobre alguém com ficha; o vínculo pode existir em qualquer tipo de registro.
        const free = await addEntry({ kind: "clue", title: "Um cartaz", visibility })
        const hidden = await addEntry({ kind: "clue", title: "Pessoa encapuzada", subject: { kind: "npc", id: plain.id }, visibility })
        const face = await addEntry({ title: "Rosto no espelho", subject: { kind: "npc", id: drawn.id }, visibility })
        for (const entry of [free, hidden, face]) await publishEntry(entry.id, entry.revision)
        const player = (id: string) => read(journal(`entries/${id}`, "GET", undefined, { as: U.A })) as Promise<Record<string, unknown>>
        // A resposta de quem tem ficha é igual, campo a campo, à de quem não tem.
        const varying = { id: "", title: "", publishedAt: "" }
        expect({ ...(await player(hidden.id)), ...varying }).toEqual({ ...(await player(free.id)), ...varying })
        expect(await player(face.id)).toMatchObject({ subject: null, portraitUrl: expect.stringContaining(face.id) })
        expect(await seen(U.A)).not.toMatch(/Varn|Baronesa|"subject":\{/)
    })

    it("as notas pessoais dos jogadores não aparecem na central", async () => {
        await read(journal("notes", "POST", { title: "Desconfio do Conde", body: "Nota pessoal" }, { as: U.A }), 201)
        await addEntry({ title: "O Conde" })
        for (const path of ["overview", "records", "records?q=desconfio", "matches?name=conde"]) expect(await (await prep(path)).text()).not.toMatch(/Desconfio|Nota pessoal/)
    })
})
