import { describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import { MonsterModel } from "@/features/monsters/models/monster"
import { UserNpcModel } from "@/features/monsters/models/user-npc"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import type { WorldUnlinkedDto } from "@/features/campaigns/world/types"
import { addCharacter, addEntry, addNpc, editEntry, journal, link, op, prep, publishEntry, read, record, setupWorld, world } from "./fixture"
import { U } from "./mocks"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

const unlinked = () => read(prep("unlinked")) as Promise<WorldUnlinkedDto[]>

describe("fichas da mesa no mundo", () => {
    it("leva o NPC já cadastrado para o mundo uma vez só, mesmo com o pedido repetido", async () => {
        const npc = await addNpc("Izek")
        const operation = op()
        const first = await read(link("npc", npc.id, null, { operation }), 201)
        expect(await read(link("npc", npc.id, null, { operation }), 201)).toEqual(first)
        const error = await read(link("npc", npc.id), 409)
        expect(error).toMatchObject({ code: "SUBJECT_LINKED", details: { entryId: first.id } })
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
        expect((await record(first.id)).entry).toMatchObject({ title: "Izek", status: null })
        expect(await unlinked()).toEqual([])
    })

    it("agrupa as cópias e aponta o homônimo sem decidir por ele", async () => {
        await Promise.all([addNpc("Lobo"), addCharacter("Ezmerelda")])
        for (let i = 0; i < 2; i++) await addNpc("Lobo")
        await Npcs.updateMany({ campaignId: world.id }, { $set: { sourceKind: "monster", sourceId: "d".repeat(24) } })
        const namesake = await addEntry({ title: "Ezmerelda", kind: "character" })
        const place = await addEntry({ kind: "location", title: "Lobo", body: "Uma **taverna**." })
        const groups = await unlinked()
        expect(groups).toHaveLength(2)
        const wolves = groups.find((group) => group.name === "Lobo")!
        expect(wolves.sheets).toHaveLength(3)
        expect(wolves.matches).toEqual([expect.objectContaining({ id: place.id, linkable: false, excerpt: "Uma taverna." })])

        const person = groups.find((group) => group.name === "Ezmerelda")!
        expect(person.matches).toEqual([expect.objectContaining({ id: namesake.id, linkable: true })])
        await read(link("character", person.sheets[0]!.id, { id: namesake.id, revision: namesake.revision }), 201)
        expect((await record(namesake.id)).sheet).toMatchObject({ kind: "character", name: "Ezmerelda" })
        expect((await read(prep("matches?name=ezmerelda")))).toEqual([expect.objectContaining({ id: namesake.id, linkable: false })])
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(2)
    })

    it("NPCs homônimos de origens diferentes não são cópias, nem personagens com o mesmo nome", async () => {
        const ids: string[] = []
        for (let i = 0; i < 3; i++) ids.push((await addNpc("Izek")).id)
        // A numeração recomeça em cada origem: as duas têm uma "cópia 1".
        for (const [i, [source, instanceNumber]] of ([["d", 1], ["d", 2], ["e", 1]] as const).entries())
            await Npcs.updateOne({ _id: ids[i] }, { $set: { sourceKind: "monster", sourceId: source.repeat(24), instanceNumber } })
        const lias = [await addCharacter("Lia"), await addCharacter("Lia")].map((sheet) => sheet._id)
        await Characters.updateOne({ _id: lias[1] }, { $set: { memberId: world.a } })
        const groups = await unlinked()
        const sheets = (kind: string) => groups.filter((group) => group.kind === kind).map((group) => group.sheets.map((sheet) => sheet.id))
        expect(sheets("npc")).toEqual([[ids[0], ids[1]], [ids[2]]])
        expect(sheets("character")).toEqual([[lias[0]], [lias[1]]])
        expect(groups.find((group) => group.sheets[0]!.id === lias[1])).toMatchObject({ origin: null, memberId: world.a, sheets: [{ createdAt: expect.any(String) }] })
    })

    it("cada ficha traz o nome da origem específica, sem expor NPC pessoal de outra pessoa", async () => {
        const source = { source: "Manual", description: "Uma criatura.", type: "humanoid", size: "S", alignment: "CE", armorClass: "13", hitPointsFormula: "2d6", challengeRating: "1/4" } as const
        const [goblin, kobold] = await MonsterModel.create([{ ...source, name: "Goblin" }, { ...source, name: "Kobold" }])
        const [mine, foreign] = await UserNpcModel.create([{ ...source, name: "Capanga", userId: U.gm }, { ...source, name: "Segredo alheio", userId: U.A }])
        const origins = [["monster", goblin!._id], ["monster", kobold!._id], ["monster", "f".repeat(24)], ["userNpc", mine!._id], ["userNpc", foreign!._id], ["custom", null]] as const
        const ids: string[] = []
        for (const [sourceKind, sourceId] of origins) {
            const npc = await addNpc("Izek")
            await Npcs.updateOne({ _id: npc.id }, { $set: { sourceKind, sourceId: sourceId && String(sourceId), instanceNumber: 1 } })
            ids.push(npc.id)
        }
        const groups = await unlinked()
        expect(ids.map((id) => groups.find((group) => group.sheets[0]!.id === id)!.originName)).toEqual(["Goblin", "Kobold", null, "Capanga", null, null])
        expect(groups[0]!.sheets[0]!.revision).toBe(1)
    })

    it("a grafia do id não abre um segundo vínculo, nem quando o vínculo antigo está em maiúsculas", async () => {
        const npc = await addNpc("Izek")
        const upper = npc.id.toUpperCase()
        const first = await addEntry({ title: "Izek", subject: { kind: "npc", id: upper } })
        expect((await JournalEntries.findById(first.id).lean())!.draft.subject!.id).toBe(npc.id)

        await JournalEntries.updateOne({ _id: first.id }, { $set: { "draft.subject.id": upper } })
        expect(await record(first.id)).toMatchObject({ sheet: { id: npc.id }, sheetRemoved: false, entry: { subject: { id: npc.id } } })
        expect(await unlinked()).toEqual([])
        expect((await read(journal("subjects"))).find((option: { id: string }) => option.id === npc.id).entry).toMatchObject({ id: first.id })
        for (const id of [npc.id, upper]) {
            expect(await read(link("npc", id), 409)).toMatchObject({ code: "SUBJECT_LINKED", details: { entryId: first.id } })
            await read(addEntryRaw(id), 409)
        }
        await editEntry(first.id, first.revision, { title: "Izek", body: "Editado.", subject: { kind: "npc", id: npc.id } })
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
    })

    it("duas vinculações simultâneas da mesma ficha: uma vence e a outra recebe o registro existente", async () => {
        const npc = await addNpc("Izek")
        const results = await Promise.all([link("npc", npc.id), link("npc", npc.id), addEntryRaw(npc.id)])
        expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409])
        expect(await JournalEntries.countDocuments({ campaignId: world.id, "draft.subject.id": npc.id })).toBe(1)
    })

    it("exige a revisão vista e não troca a ficha de quem já tem uma", async () => {
        const [first, second] = [await addNpc("Izek"), await addNpc("Outro")]
        const entry = await addEntry({ title: "Izek" })
        await read(link("npc", first.id, { id: entry.id, revision: entry.revision + 1 }), 409)
        await read(link("npc", first.id, { id: entry.id, revision: entry.revision }), 201)
        expect(await read(link("npc", second.id, { id: entry.id, revision: entry.revision + 1 }), 409)).toMatchObject({ code: "RECORD_LINKED" })
        const place = await addEntry({ kind: "location", title: "Torre" })
        await read(link("npc", second.id, { id: place.id, revision: place.revision }), 400)
    })

    it("duplicata antiga continua editável, com aviso, mas não ganha uma terceira", async () => {
        const npc = await addNpc("Izek")
        const subject = { kind: "npc", id: npc.id }
        const one = await addEntry({ title: "Izek", subject })
        const two = await addEntry({ title: "O Ajudante" })
        await JournalEntries.updateOne({ _id: two.id }, { $set: { "draft.subject": subject } })
        await editEntry(two.id, two.revision, { title: "O Ajudante", body: "Editado.", subject })
        expect((await record(one.id)).duplicates).toEqual([{ id: two.id, title: "O Ajudante" }])
        await read(journal("entries", "POST", { kind: "npc", title: "Terceiro", subject }), 409)
    })

    it("restaurar uma versão não rouba a ficha que hoje é de outro registro", async () => {
        const npc = await addNpc("Izek")
        const subject = { kind: "npc", id: npc.id }
        const old = await addEntry({ title: "Izek", subject })
        const published = await publishEntry(old.id, old.revision)
        const freed = await editEntry(old.id, published.revision, { title: "Izek", subject: null })
        await addEntry({ title: "Novo dono", subject })
        await read(journal(`entries/${old.id}/versions/1/restore`, "POST", {}, { rev: freed.revision }), 409)
    })

    it("cria a ficha a partir do registro, e desfaz tudo se o vínculo for recusado", async () => {
        const entry = await addEntry({ title: "Baba Lysaga" })
        const npc = await addNpc("Baba Lysaga", { entryId: entry.id })
        expect((await record(entry.id)).sheet?.id).toBe(npc.id)
        const place = await addEntry({ kind: "location", title: "Cabana" })
        await addNpc("Cabana", { entryId: place.id }, 400)
        expect(await Npcs.countDocuments({ campaignId: world.id })).toBe(1)
    })

    it("campanha arquivada e ficha de outra campanha são recusadas", async () => {
        const npc = await addNpc("Izek")
        await read(link("npc", npc.id, null, { campaign: world.other }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        const res = await link("npc", npc.id)
        expect(res.status).toBeGreaterThanOrEqual(400)
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(0)
    })
})

const addEntryRaw = (id: string) => journal("entries", "POST", { kind: "npc", title: "Izek", subject: { kind: "npc", id } })
