import { expect, it, vi } from "vitest"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { addEntry, addNpc, journal, npcs, publishEntry, read, record, recordTitles, setupWorld } from "./fixture"
import { publish, U } from "./mocks"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

const rename = async (npc: { id: string; revision: number }, name: string) => read(npcs(npc.id, "PATCH", { statBlock: { name } }, { rev: npc.revision }))
const visible = { visibility: { mode: "party", memberIds: [] } }

it("nomes iguais acompanham a ficha, e a publicação só muda quando o mestre publica", async () => {
    const npc = await addNpc("Capitão")
    const entry = await addEntry({ title: "Capitão", subject: { kind: "npc", id: npc.id }, ...visible })
    await publishEntry(entry.id, entry.revision)
    publish.mockClear()
    await rename(npc, "Capitão Drust")

    expect((await record(entry.id)).entry).toMatchObject({ title: "Capitão Drust", master: { dirty: true, published: true } })
    expect(await recordTitles("?q=drust")).toEqual(["Capitão Drust"])
    expect((await read(journal(`entries/${entry.id}`, "GET", undefined, { as: U.A }))).title).toBe("Capitão")
    const told = publish.mock.calls.filter(([, event]) => event === CAMPAIGN_EVENTS.journal).flatMap(([channels]) => channels)
    expect(told).toEqual([campaignsUserChannel(U.gm)])
})

it("título diferente do nome da ficha é escolha do mestre e não muda", async () => {
    const npc = await addNpc("Duque Varn")
    const entry = await addEntry({ title: "O Encapuzado", subject: { kind: "npc", id: npc.id } })
    await rename(npc, "Duque Varn II")
    const after = await record(entry.id)
    expect(after.entry).toMatchObject({ title: "O Encapuzado", master: { revision: entry.revision } })
    expect(after.sheet?.name).toBe("Duque Varn II")
})

it("editor aberto durante a troca de nome recebe conflito em vez de sobrescrever", async () => {
    const npc = await addNpc("Capitão")
    const subject = { kind: "npc", id: npc.id }
    const entry = await addEntry({ title: "Capitão", subject })
    await rename(npc, "Drust")
    const res = await journal(`entries/${entry.id}`, "PATCH", { kind: "npc", title: "Capitão", body: "Digitado.", subject }, { rev: entry.revision })
    expect(res.status).toBe(409)
    expect((await record(entry.id)).entry.title).toBe("Drust")
})
