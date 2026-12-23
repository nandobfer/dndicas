import mongoose from "mongoose"
import { describe, expect, it, vi } from "vitest"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { planRoute } from "@/features/campaigns/server/plan/route"
import { journalLiveEntries } from "@/lib/db/migrations/journal-live-entries"
import { addEntry, caller, editEntry, journal, party, read, setupWorld, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)

setupWorld()

const plan = caller("plan", planRoute as unknown as Handler)
const raw = (id: string) => JournalEntries.collection.findOne({ _id: new mongoose.Types.ObjectId(id) })
/** Volta a entrada ao formato de antes da DND-153: sem `happened`, com o que mais o caso pedir. */
const legacy = (id: string, set: Record<string, unknown> = {}) => JournalEntries.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { happened: 1 }, ...(Object.keys(set).length ? { $set: set } : {}) })
const seen = (id: string) => journal(`entries/${id}`, "GET", undefined, { as: U.A })

describe("migração journal-live-entries", () => {
    it("nunca publicada marcada para o grupo vira “Só mestre”, e um editor aberto antes recebe conflito", async () => {
        const entry = await addEntry({ title: "Plano do vilão", body: "Segredo", visibility: party })
        await legacy(entry.id, { publication: null, dirty: true })
        const before = (await raw(entry.id))!
        expect(await journalLiveEntries()).toMatchObject({ hidden: 1 })
        const after = (await raw(entry.id))!
        expect(after).toMatchObject({ visibility: { mode: "master", memberIds: [] }, publication: null, dirty: false, happened: false, revision: entry.revision + 1 })
        expect(after.updatedAt).toEqual(before.updatedAt)
        expect(after.draft).toEqual(before.draft)
        expect((await seen(entry.id)).status).toBe(404)
        await editEntry(entry.id, entry.revision, { title: "Plano do vilão", visibility: party }, 409)
        expect((await seen(entry.id)).status).toBe(404)
    })

    it("publicada com alterações fica pendente: o jogador segue no texto de antes até o mestre salvar", async () => {
        const entry = await addEntry({ title: "Mapa antigo", visibility: party })
        await legacy(entry.id, { "draft.title": "Mapa novo", dirty: true })
        const before = (await raw(entry.id))!
        expect(await journalLiveEntries()).toMatchObject({ hidden: 0 })
        expect(await raw(entry.id)).toEqual({ ...before, happened: false })
        expect((await read(seen(entry.id))).title).toBe("Mapa antigo")
        expect((await read(journal(`entries/${entry.id}`))).master.pending).toBe(true)
        await editEntry(entry.id, entry.revision, { title: "Mapa novo", visibility: party })
        expect((await read(seen(entry.id))).title).toBe("Mapa novo")
    })

    it("marca como acontecido só o que o plano já contava, e repetir não muda nada", async () => {
        const make = async (over: Record<string, unknown>, set: Record<string, unknown> = {}) => {
            const { id } = await addEntry({ visibility: party, ...over })
            await legacy(id, set)
            return id
        }
        const chapter = await make({ kind: "chapter", title: "Capítulo" })
        const dated = await make({ kind: "location", title: "Com data", timeline: { order: 1, label: "" } })
        const linked = await make({ kind: "quest", title: "Ligada ao plano", status: "done" })
        const old = await make({ kind: "clue", title: "Ligada a uma versão" })
        const npc = await make({ title: "Ireena" })
        const own = await make({ kind: "event", title: "Nunca publicada" }, { publication: null })
        const at = new Date()
        await CampaignPlans.collection.insertOne({ campaignId: "x", nodes: [{ id: "n", entryId: linked }, { id: "m", entryId: null }], revision: 1, createdAt: at, updatedAt: at } as never)
        await CampaignPlanVersions.collection.insertOne({ campaignId: "x", version: 1, content: { nodes: [{ id: "n", entryId: old }] }, createdAt: at } as never)

        expect(await journalLiveEntries()).toEqual({ hidden: 1, happened: 4 })
        const marks = Object.fromEntries(await Promise.all(Object.entries({ chapter, dated, linked, old, npc, own }).map(async ([name, id]) => [name, (await raw(id))!.happened])))
        expect(marks).toEqual({ chapter: true, dated: true, linked: true, old: true, npc: false, own: false })
        const before = await JournalEntries.collection.find({}).toArray()
        expect(await journalLiveEntries()).toEqual({ hidden: 0, happened: 0 })
        expect(await JournalEntries.collection.find({}).toArray()).toEqual(before)
        expect((await read(plan(""))).facts.map((fact: { title: string }) => fact.title).sort()).toEqual(["Capítulo", "Com data", "Ligada a uma versão", "Ligada ao plano"])
    })
})
