import { describe, expect, it, vi } from "vitest"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { sessions, type Recording } from "@/features/campaigns/models/recordings"
import { plays, type PlayDoc } from "@/features/campaigns/models/plays"
import { Scenes } from "@/features/campaigns/models/scenes"
import { analyses, items, type AnalysisDoc, type ItemDoc } from "@/features/campaigns/models/session-analysis"
import { nextAction, type NextActionInput } from "@/features/campaigns/world/next-action"
import type { PreparationOverviewDto } from "@/features/campaigns/world/types"
import { recording } from "../analysis/fixture"
import { addEntry, journal, op, party, prep, read, setupWorld, world } from "./fixture"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

const overview = () => read(prep("overview")) as Promise<PreparationOverviewDto>
const ready: NextActionInput = { archived: false, players: 2, review: false, lastSessionAt: 100, stateAt: 200, stateDirty: false, scenes: 1, records: 1 }

describe("próxima ação", () => {
    it.each([
        ["invite", { players: 0, review: true }],
        ["review", { review: true, stateAt: null }],
        ["state", { stateAt: 50, stateDirty: true }],
        ["state", { stateAt: null }],
        ["publish", { stateDirty: true, scenes: 0 }],
        ["scene", { scenes: 0, records: 0 }],
        ["record", { records: 0 }],
        ["play", {}],
        ["play", { lastSessionAt: null, stateAt: null }],
        [null, { archived: true, players: 0 }],
    ] as const)("%s", (expected, over) => expect(nextAction({ ...ready, ...over })).toBe(expected))
})

describe("visão geral", () => {
    it("campanha vazia orienta o primeiro passo sem inventar histórico", async () => {
        expect(await overview()).toMatchObject({ failed: [], session: null, chapter: null, scene: null, recent: [], next: "scene" })
        await MemberModel.deleteMany({ campaignId: world.id, role: "player" })
        expect((await overview()).next).toBe("invite")
    })

    it("mostra onde o grupo parou e segue a preparação passo a passo", async () => {
        await sessions().deleteMany({})
        await analyses().deleteMany({})
        const base = { campaignId: world.id, members: { a: "", b: "", c: "" }, characters: { b: "", c: "" }, npc: "" }
        await sessions().insertMany([recording(base, { _id: "antiga", startedAt: 1000, endedAt: 2000 }), recording(base, { _id: "ultima", startedAt: 5000, endedAt: 6000 })] as Recording[])
        const { instance } = recording(base)
        await analyses().insertOne({ _id: "ultima", instance, campaignId: world.id, status: "review", published: 0, revision: 1 } as AnalysisDoc)
        const chapter = await addEntry({ kind: "chapter", title: "A névoa", body: "O grupo **chegou** a Barovia." })

        let now = await overview()
        expect(now.session).toEqual({ id: "ultima", recording: "ultima", title: "", startedAt: 5000, endedAt: 6000, review: true })
        expect(now.chapter).toEqual({ id: chapter.id, title: "A névoa", excerpt: "O grupo chegou a Barovia.", masterOnly: true })
        expect(now.next).toBe("review")

        await analyses().updateOne({ _id: "ultima" }, { $set: { published: 1 } })
        expect((await overview()).next).toBe("state")
        const saved = await read(journal("state", "PUT", { scene: "Estrada de Svalich" }, { rev: 0 }))
        now = await overview()
        expect(now.state?.draft?.scene).toBe("Estrada de Svalich")
        expect(now.next).toBe("publish")
        await read(journal("state/publish", "POST", {}, { rev: saved.revision }))

        const npc = await addEntry({ title: "Ismark", visibility: party })
        // Entrada nenhuma vira pendência de publicação, nem a que veio da migração com o texto anterior.
        await JournalEntries.updateOne({ _id: npc.id }, { $set: { dirty: true } })
        expect(await overview()).not.toHaveProperty("pending")
        expect((await overview()).next).toBe("scene")
        await Scenes.create({ campaignId: world.id, name: "Taverna", revision: 1, createdBy: "x", updatedBy: "x" })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { table: { version: 1, activeScene: { sceneId: op(), name: "Taverna" } } } }, { strict: false })
        now = await overview()
        expect(now.next).toBe("play")
        expect(now.scene?.name).toBe("Taverna")
    })

    it("a partida sem gravação também conta como a última sessão", async () => {
        const play = { campaignId: world.id, sessionId: null, chapter: "", origin: "manual", status: "closed", recordings: [] }
        await plays().insertMany([
            { ...play, _id: "gravada", title: "Descida", startedAt: 4900, endedAt: 6100, recordings: ["ultima"], analysisId: "ultima" },
            { ...play, _id: "manual", title: "Na taverna", startedAt: 9000, endedAt: 9500 },
        ] as unknown as PlayDoc[])
        await sessions().deleteMany({})
        await analyses().deleteMany({})
        const base = { campaignId: world.id, members: { a: "", b: "", c: "" }, characters: { b: "", c: "" }, npc: "" }
        await sessions().insertOne(recording(base, { _id: "ultima", startedAt: 5000, endedAt: 6000 }) as Recording)
        await analyses().insertOne({ _id: "manual", instance: recording(base).instance, campaignId: world.id, status: "review", published: 0, revision: 1 } as AnalysisDoc)
        const now = await overview()
        expect(now.session).toEqual({ id: "manual", recording: null, title: "Na taverna", startedAt: 9000, endedAt: 9500, review: true })
        expect(now.next).toBe("review")
        // Revisada sem nada para os jogadores: não há o que publicar, e a próxima ação segue adiante.
        const item = { _id: "i1", session: "manual", group: "recap", section: "summary", status: "pending", visibility: { mode: "master", memberIds: [] } }
        await items().insertOne(item as unknown as ItemDoc)
        expect((await overview()).session?.review).toBe(true)
        await items().updateOne({ _id: "i1" }, { $set: { status: "approved" } })
        expect((await overview()).session?.review).toBe(false)
        await items().updateOne({ _id: "i1" }, { $set: { "visibility.mode": "party" } })
        expect((await overview()).session?.review).toBe(true)
        await plays().deleteOne({ _id: "manual" })
        expect((await overview()).session).toMatchObject({ id: "ultima", recording: "ultima", title: "Descida", startedAt: 4900 })
    })

    it("arquivada é só consulta, e um bloco com falha não derruba os demais", async () => {
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await overview()).toMatchObject({ status: "archived", next: null, failed: [] })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "active" } })
        const spy = vi.spyOn(Scenes, "countDocuments").mockImplementation(() => {
            throw new Error("banco fora")
        })
        expect(await overview()).toMatchObject({ failed: ["table"], next: null, counts: expect.any(Object) })
        spy.mockRestore()
    })
})
