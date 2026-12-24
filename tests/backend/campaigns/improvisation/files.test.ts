import { Types } from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { claimOpexFiles, listSessionFiles, loadSessionFile, reserveOpexFile } from "@/features/opex-agent/server/files"
import type { OpexServerScope } from "@/features/opex-agent/server/scope"
import { OpexFile, OpexMessage, OpexSession } from "@/lib/db/models/Opex"
import { setupWorld, world } from "../world/fixture"
import { U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => ({ ...(await import("../world/mocks")).storage, getUploadUrl: vi.fn(async () => "https://s3/upload") }))
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)

/** Anexos do chat entre campanhas (DND-144): enviados, ainda pendentes e de antes de a origem ser registrada. */
setupWorld()
const limits = { maxPerMessage: 5, maxSizeMb: 10 }
const scope: OpexServerScope = { kind: "user", actor: { id: U.gm, name: "gm", role: "user", permissions: ["campaigns.play", "campaigns.journal.agent"] } }
let session: string
let seq: number
beforeEach(async () => {
    await Promise.all([OpexFile.deleteMany({}), OpexMessage.deleteMany({}), OpexSession.deleteMany({})])
    session = String((await OpexSession.create({ userId: U.gm, title: "Mesa", status: "idle", nextSeq: 0, messageCount: 0 }))._id)
    seq = 0
})

/** Reserva pela mesma porta da tela e dá o envio por confirmado. */
async function attach(campaignId: string | null) {
    const { id } = await reserveOpexFile(session, { name: "mapa.txt", size: 3, mediaType: "text/plain", campaignId }, limits, scope)
    await OpexFile.updateOne({ _id: id }, { $set: { ready: true } })
    return id
}
/** Direto na coleção: sem o campo, é um anexo ou mensagem de antes da DND-144. */
async function legacyFile(messageId: Types.ObjectId | null) {
    const _id = new Types.ObjectId()
    await OpexFile.collection.insertOne({ _id, sessionId: new Types.ObjectId(session), messageId, pending: !messageId, ready: true, name: "velho.txt", mediaType: "text/plain", size: 3, key: "k", uploadKey: "u", createdAt: new Date() })
    return String(_id)
}
async function message(role: "user" | "assistant", origin: object = {}) {
    const _id = new Types.ObjectId()
    await OpexMessage.collection.insertOne({ _id, sessionId: new Types.ObjectId(session), seq: seq++, role, text: "", parts: [], modelMessages: "[]", createdAt: new Date(), ...origin })
    return _id
}
const seen = async (campaignId: string | null) => (await listSessionFiles(session, campaignId)).map((file) => file.id)

describe("anexos do chat entre campanhas", () => {
    it("o que foi anexado numa campanha e ainda não foi enviado não aparece, não abre e não vai em mensagem de outra", async () => {
        const [here, free] = [await attach(world.id), await attach(null)]
        expect(await seen(world.id)).toEqual([here, free])
        for (const elsewhere of [world.other, null]) {
            expect(await seen(elsewhere)).toEqual([free])
            await expect(loadSessionFile(session, here, elsewhere)).rejects.toMatchObject({ status: 404 })
            await expect(claimOpexFiles(session, new Types.ObjectId(), [here], limits, elsewhere)).rejects.toMatchObject({ status: 409, code: "OPEX_FILE_OTHER_CAMPAIGN" })
        }
        expect(await claimOpexFiles(session, new Types.ObjectId(), [here, free], limits, world.id)).toHaveLength(2)
    })

    it("sem poder conferir a campanha informada, a reserva é recusada em vez de virar anexo de fora dela", async () => {
        const reserve = (who: OpexServerScope, campaignId: string | null) => reserveOpexFile(session, { name: "mapa.txt", size: 3, mediaType: "text/plain", campaignId }, limits, who)
        // A permissão caiu com a tela da campanha ainda aberta.
        const revoked: OpexServerScope = { kind: "user", actor: { id: U.gm, name: "gm", role: "user", permissions: ["campaigns.play"] } }
        await expect(reserve(revoked, world.id)).rejects.toMatchObject({ status: 403, code: "OPEX_FILE_CAMPAIGN_DENIED" })
        await expect(reserve(scope, String(new Types.ObjectId()))).rejects.toMatchObject({ status: 403, code: "OPEX_FILE_CAMPAIGN_DENIED" })
        expect(await OpexFile.countDocuments({})).toBe(0)
        await reserve(revoked, null)
        expect(await OpexFile.countDocuments({ campaignId: null })).toBe(1)
    })

    it("anexo antigo segue a origem da pergunta, inferida pela resposta", async () => {
        const file = await legacyFile(await message("user"))
        await message("assistant", { campaignId: world.id })
        expect(await seen(world.id)).toEqual([file])
        for (const elsewhere of [world.other, null]) expect(await seen(elsewhere)).toEqual([])
    })

    it("anexo antigo de origem desconhecida só passa numa conversa que nunca esteve em campanha", async () => {
        const loose = [await legacyFile(null), await legacyFile(await message("user"))]
        expect(await seen(null)).toEqual(loose)
        expect(await seen(world.id)).toEqual([])
        await message("assistant")
        await message("user", { campaignId: world.id })
        for (const screen of [world.id, world.other, null]) expect(await seen(screen)).toEqual([])
        await expect(claimOpexFiles(session, new Types.ObjectId(), [loose[0]!], limits, null)).rejects.toMatchObject({ code: "OPEX_FILE_OTHER_CAMPAIGN" })
    })
})
