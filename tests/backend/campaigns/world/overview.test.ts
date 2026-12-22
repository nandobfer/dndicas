import { describe, expect, it, vi } from "vitest"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { sessions, type Recording } from "@/features/campaigns/models/recordings"
import { Scenes } from "@/features/campaigns/models/scenes"
import { analyses, type AnalysisDoc } from "@/features/campaigns/models/session-analysis"
import { nextAction, type NextActionInput } from "@/features/campaigns/world/next-action"
import type { PreparationOverviewDto } from "@/features/campaigns/world/types"
import { recording } from "../analysis/fixture"
import { addEntry, editEntry, journal, op, prep, publishEntry, read, setupWorld, world } from "./fixture"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

const overview = () => read(prep("overview")) as Promise<PreparationOverviewDto>
const ready: NextActionInput = { archived: false, players: 2, review: false, lastSessionAt: 100, stateAt: 200, pending: 0, scenes: 1, records: 1 }

describe("próxima ação", () => {
    it.each([
        ["invite", { players: 0, review: true }],
        ["review", { review: true, stateAt: null }],
        ["state", { stateAt: 50, pending: 3 }],
        ["state", { stateAt: null }],
        ["publish", { pending: 1, scenes: 0 }],
        ["scene", { scenes: 0, records: 0 }],
        ["record", { records: 0 }],
        ["play", {}],
        ["play", { lastSessionAt: null, stateAt: null }],
        [null, { archived: true, players: 0 }],
    ] as const)("%s", (expected, over) => expect(nextAction({ ...ready, ...over })).toBe(expected))
})

describe("visão geral", () => {
    it("campanha vazia orienta o primeiro passo sem inventar histórico", async () => {
        expect(await overview()).toMatchObject({ failed: [], session: null, chapter: null, scene: null, pending: [], recent: [], next: "scene" })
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
        expect(now.session).toEqual({ id: "ultima", startedAt: 5000, endedAt: 6000, review: true })
        expect(now.chapter).toEqual({ id: chapter.id, title: "A névoa", excerpt: "O grupo chegou a Barovia.", published: false })
        expect(now.next).toBe("review")

        await analyses().updateOne({ _id: "ultima" }, { $set: { published: 1 } })
        expect((await overview()).next).toBe("state")
        const saved = await read(journal("state", "PUT", { scene: "Estrada de Svalich" }, { rev: 0 }))
        now = await overview()
        expect(now.state?.draft?.scene).toBe("Estrada de Svalich")
        expect(now.next).toBe("publish")
        await read(journal("state/publish", "POST", {}, { rev: saved.revision }))

        const npc = await addEntry({ title: "Ismark", visibility: { mode: "party", memberIds: [] } })
        const published = await publishEntry(npc.id, npc.revision)
        const edited = await editEntry(npc.id, published.revision, { title: "Ismark", body: "Mudou.", visibility: { mode: "party", memberIds: [] } })
        now = await overview()
        expect(now.pending).toEqual([{ id: npc.id, kind: "npc", title: "Ismark" }])
        expect(now.next).toBe("publish")
        await publishEntry(npc.id, edited.revision)

        expect((await overview()).next).toBe("scene")
        await Scenes.create({ campaignId: world.id, name: "Taverna", revision: 1, createdBy: "x", updatedBy: "x" })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { table: { version: 1, activeScene: { sceneId: op(), name: "Taverna" } } } }, { strict: false })
        now = await overview()
        expect(now.next).toBe("play")
        expect(now.scene?.name).toBe("Taverna")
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
