import mongoose from "mongoose"
import { describe, expect, it, vi } from "vitest"
import { JournalEntries, JournalVersions } from "@/features/campaigns/models/journal"
import { WORLD_LIMITS } from "@/features/campaigns/world/constants"
import { addEntry, addNpc, editEntry, journal, party, prep, read, record, recordTitles, setupWorld, world } from "./fixture"
import { U } from "./mocks"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

describe("um registro, duas portas", () => {
    it("o NPC da preparação é o mesmo objeto do diário, com cidade e facção", async () => {
        const city = await addEntry({ kind: "location", title: "Vallaki", body: "Cidade murada." })
        const faction = await addEntry({ kind: "faction", title: "Guarda do Barão", body: "" })
        const sheet = await addNpc("Ismark")
        const relations = [
            { entryId: city.id, label: "mora em" },
            { entryId: faction.id, label: "serve a" },
        ]
        const npc = await addEntry({ title: "Ismark", relations, subject: { kind: "npc", id: sheet.id } })

        expect((await record(npc.id)).sheet).toMatchObject({ kind: "npc", id: sheet.id, name: "Ismark" })
        await editEntry(npc.id, npc.revision, { title: "Ismark, o Menor", body: "Filho do burgomestre.", relations, subject: { kind: "npc", id: sheet.id } })
        const after = await record(npc.id)
        expect(after.entry).toMatchObject({ id: npc.id, title: "Ismark, o Menor", body: "Filho do burgomestre." })
        expect(after.entry.relations.map((relation) => relation.title).sort()).toEqual(["Guarda do Barão", "Vallaki"])
        // A relação aparece também no lado que não a escreveu, com o nome atual.
        expect((await record(city.id)).incoming).toEqual([expect.objectContaining({ entryId: npc.id, title: "Ismark, o Menor", label: "mora em" })])
        expect(await JournalEntries.countDocuments({ campaignId: world.id, kind: "npc" })).toBe(1)
    })

    it("guarda a origem no catálogo e recusa a que não existe ou não combina com o tipo", async () => {
        const monster = await mongoose.connection.collection("monsters").insertOne({ name: "Vampiro", status: "active" })
        const catalog = { kind: "monster", id: String(monster.insertedId) }
        const npc = await addEntry({ catalog })
        expect((await record(npc.id)).catalog).toEqual({ ...catalog, name: "Vampiro" })
        expect((await read(journal(`entries/${npc.id}/draft`))).catalog).toEqual({ ...catalog, name: "Vampiro" })
        const unknown = { kind: "monster", id: "b".repeat(24) }
        await read(journal("entries", "POST", { kind: "npc", title: "Strahd", catalog: unknown }), 400)
        await read(journal("entries", "POST", { kind: "location", title: "Castelo", catalog }), 400)
        // Saiu do catálogo depois: continua salvável, sem nome.
        await mongoose.connection.collection("monsters").deleteOne({ _id: monster.insertedId })
        await editEntry(npc.id, npc.revision, { catalog, body: "Outro texto." })
        expect((await record(npc.id)).catalog).toEqual({ ...catalog, name: null })
    })

    it("a origem fica fora das versões, e restaurar mantém a de hoje", async () => {
        const { insertedIds } = await mongoose.connection.collection("monsters").insertMany([{ name: "Vampiro", status: "active" }, { name: "Lich", status: "active" }])
        const [old, now] = [insertedIds[0], insertedIds[1]].map((id) => ({ kind: "monster", id: String(id) }))
        const npc = await addEntry({ body: "Antes.", catalog: old })
        const edited = await editEntry(npc.id, npc.revision, { body: "Depois.", catalog: now })
        expect((await JournalVersions.findOne({ entryId: npc.id }).lean())!.snapshot).not.toHaveProperty("catalog")
        await read(journal(`entries/${npc.id}/versions/1/restore`, "POST", {}, { rev: edited.revision }))
        expect(await record(npc.id)).toMatchObject({ entry: { body: "Antes." }, catalog: { ...now, name: "Lich" } })
    })
})

describe("pesquisa e filtros", () => {
    it("filtra por tipo, situação, quem vê e texto sem acento, com as contagens de tudo", async () => {
        await addEntry({ kind: "quest", title: "Achar o sol", status: "active" })
        await addEntry({ kind: "quest", title: "Enterrar o pai", status: "done" })
        await addEntry({ kind: "clue", title: "Diário rasgado", visibility: party })
        await addEntry({ kind: "secret", title: "Ireena é Tatyana" })
        await addEntry({ kind: "chapter", title: "Sessão 1" })
        const torn = await addEntry({ kind: "clue", title: "Bilhete", visibility: { mode: "members", memberIds: [world.a] } })
        await JournalEntries.updateOne({ _id: torn.id }, { $set: { dirty: true } })

        expect(await recordTitles("?kind=quest&status=active")).toEqual(["Achar o sol"])
        expect(await recordTitles("?audience=party")).toEqual(["Diário rasgado"])
        expect(await recordTitles("?audience=members")).toEqual(["Bilhete"])
        expect(await recordTitles("?audience=pending")).toEqual(["Bilhete"])
        expect((await recordTitles("?audience=master")).sort()).toEqual(["Achar o sol", "Enterrar o pai", "Ireena é Tatyana"])
        await read(prep("records?audience=qualquer"), 400)
        expect(await recordTitles("?q=diario")).toEqual(["Diário rasgado"])
        // Capítulo é do diário, não um registro do mundo; os caracteres especiais não viram expressão.
        expect((await recordTitles()).sort()).toEqual(["Achar o sol", "Bilhete", "Diário rasgado", "Enterrar o pai", "Ireena é Tatyana"])
        expect(await recordTitles("?q=.*")).toEqual([])
        expect((await read(prep("records?kind=clue"))).counts).toMatchObject({ quest: 2, clue: 2, secret: 1, npc: 0 })
        await read(prep("records?kind=chapter"), 400)
    })

    it("pagina sem repetir e não mistura campanhas", async () => {
        const total = WORLD_LIMITS.page + 3
        await JournalEntries.insertMany(
            Array.from({ length: total }, (_, i) => ({ campaignId: world.id, kind: "location", draft: { title: `Local ${i}`, search: `local ${i}` }, visibility: { mode: "master", memberIds: [] }, createdBy: U.gm, updatedBy: U.gm, operation: `op-${i}` })),
        )
        await addEntry({ title: "De outra mesa" }, { campaign: world.other })
        const first = await read(prep("records"))
        const second = await read(prep(`records?cursor=${first.next}`))
        const ids = [...first.items, ...second.items].map((item: { entry: { id: string } }) => item.entry.id)
        expect(ids).toHaveLength(total)
        expect(new Set(ids).size).toBe(total)
        expect(second.next).toBeNull()
    })
})

describe("referências removidas", () => {
    it("mostra ao mestre, não impede salvar e recusa uma referência nova inválida", async () => {
        const city = await addEntry({ kind: "location", title: "Vallaki" })
        const sheet = await addNpc("Ismark")
        const relations = [{ entryId: city.id, label: "mora em" }]
        const subject = { kind: "npc", id: sheet.id }
        const npc = await addEntry({ title: "Ismark", relations, subject })
        await read(journal(`entries/${city.id}`, "DELETE", undefined, { rev: city.revision }))
        await mongoose.connection.collection("campaign_npcs").updateOne({ _id: new mongoose.Types.ObjectId(sheet.id) }, { $set: { active: false } })

        const broken = await record(npc.id)
        expect(broken).toMatchObject({ sheet: null, sheetRemoved: true, removedRelations: [{ entryId: city.id, label: "mora em" }] })
        expect(broken.entry.relations).toEqual([])
        const saved = await editEntry(npc.id, npc.revision, { title: "Ismark", body: "Mudou.", relations, subject })
        await editEntry(npc.id, saved.revision, { title: "Ismark", relations: [...relations, { entryId: "c".repeat(24), label: "" }], subject }, 400)
        // Mostrar ao grupo e retirar a referência seguem possíveis.
        const shown = await editEntry(npc.id, saved.revision, { title: "Ismark", body: "Mudou.", relations, subject, visibility: party })
        await editEntry(npc.id, shown.revision, { title: "Ismark", relations: [], subject: null })
        expect(await record(npc.id)).toMatchObject({ sheetRemoved: false, removedRelations: [] })
    })
})
