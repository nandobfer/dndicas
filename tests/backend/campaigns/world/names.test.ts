import mongoose from "mongoose"
import { expect, it, vi } from "vitest"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { followSheet } from "@/features/campaigns/server/world/links"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { addCharacter, addEntry, addNpc, characters, editEntry, journal, npcs, party, read, record, recordTitles, setupWorld, link, world } from "./fixture"
import { publish, storage, U } from "./mocks"

vi.mock("@/lib/db", async () => (await import("./mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actor)

setupWorld()

const rename = async (npc: { id: string; revision: number }, name: string) => read(npcs(npc.id, "PATCH", { statBlock: { name } }, { rev: npc.revision }))
const visible = { visibility: party }
const seen = (id: string) => read(journal(`entries/${id}`, "GET", undefined, { as: U.A }))
const told = () => publish.mock.calls.filter(([, event]) => event === CAMPAIGN_EVENTS.journal).flatMap(([channels]) => channels as string[])

it("nomes iguais acompanham a ficha na hora, também para os jogadores", async () => {
    const npc = await addNpc("Capitão")
    const entry = await addEntry({ title: "Capitão", subject: { kind: "npc", id: npc.id }, ...visible })
    publish.mockClear()
    await rename(npc, "Capitão Drust")

    expect((await record(entry.id)).entry).toMatchObject({ title: "Capitão Drust", master: { pending: false } })
    expect(await recordTitles("?q=drust")).toEqual(["Capitão Drust"])
    expect((await seen(entry.id)).title).toBe("Capitão Drust")
    expect(told()).toContain(campaignsUserChannel(U.A))
})

it("o jogador que renomeia a própria ficha não muda o que os outros leem no diário", async () => {
    const sheet = await addCharacter("Kael")
    await Characters.updateOne({ _id: sheet._id }, { $set: { memberId: world.a } })
    const subject = { kind: "character", id: sheet._id }
    const entry = await addEntry({ kind: "character", title: "Kael", subject, ...visible })
    publish.mockClear()
    await read(characters(sheet._id, "PATCH", { name: "Rei dos Tolos" }, { as: U.A, rev: sheet.revision }))

    for (const as of [U.A, U.B]) expect(JSON.stringify(await read(journal(`entries/${entry.id}`, "GET", undefined, { as })))).not.toContain("Rei dos Tolos")
    expect(told()).toEqual([campaignsUserChannel(U.gm)])
    const now = (await record(entry.id)).entry
    expect(now).toMatchObject({ title: "Rei dos Tolos", master: { pending: true } })
    // O mestre decide: ao salvar, o nome novo passa a valer.
    await editEntry(entry.id, now.master!.revision, { kind: "character", title: "Rei dos Tolos", subject, ...visible })
    expect((await seen(entry.id)).title).toBe("Rei dos Tolos")
})

it("nome novo que é apelido secreto da entrada não chega aos jogadores, e a troca não falha", async () => {
    const npc = await addNpc("Capitão")
    const input = { title: "Capitão", subject: { kind: "npc", id: npc.id }, aliases: [{ name: "Duque Varn", secret: true }], ...visible }
    const entry = await addEntry(input)
    publish.mockClear()
    await rename(npc, "Duque Varn")
    expect((await record(entry.id)).entry).toMatchObject({ title: "Duque Varn", master: { pending: true } })
    expect(JSON.stringify(await seen(entry.id))).not.toContain("Varn")
    expect((await seen(entry.id)).title).toBe("Capitão")
    expect(told()).toEqual([campaignsUserChannel(U.gm)])
    // Nem uma segunda troca, com a entrada já pendente, a atualiza por baixo.
    await rename({ ...npc, revision: npc.revision + 1 }, "Capitão Drust")
    await read(journal(`entries/${entry.id}/blocks`, "POST", { action: "reveal", blockId: "aaaa1111" }, { rev: (await record(entry.id)).entry.master!.revision }), 404)
    expect((await seen(entry.id)).title).toBe("Capitão")
})

it("o retrato novo da ficha só chega sozinho à entrada com o mesmo nome", async () => {
    const npc = await addNpc("Duque Varn")
    await Npcs.updateOne({ _id: npc.id }, { $set: { portraitKey: "npc/velho" } })
    const subject = { kind: "npc" as const, id: npc.id }
    const same = await addEntry({ title: "Duque Varn", subject, ...visible })
    const change = async (title: string) => {
        await JournalEntries.updateOne({ _id: same.id }, { $set: { "draft.title": title } })
        return mongoose.connection.transaction((session) => followSheet({ campaignId: world.id, userId: U.gm, owner: true }, subject, { name: "Duque Varn", portraitKey: "npc/velho" }, { name: "Duque Varn", portraitKey: "npc/novo" }, session))
    }
    expect(await change("O Encapuzado")).toEqual([])
    expect(await change("Duque Varn")).toHaveLength(1)
    expect(storage.copyFile).toHaveBeenCalledTimes(1)
})

it("ligar a ficha a uma entrada de outro título não leva o rosto dela aos jogadores até o mestre salvar", async () => {
    const npc = await addNpc("Duque Varn")
    await Npcs.updateOne({ _id: npc.id }, { $set: { portraitKey: "npc/duque" } })
    const subject = { kind: "npc" as const, id: npc.id }
    const entry = await addEntry({ title: "O Encapuzado", ...visible })
    await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
    expect((await seen(entry.id)).portraitUrl).toBeNull()
    const now = (await record(entry.id)).entry.master!
    expect(now.pending).toBe(true)
    await editEntry(entry.id, now.revision, { title: "O Encapuzado", subject, ...visible })
    expect((await seen(entry.id)).portraitUrl).toEqual(expect.any(String))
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
