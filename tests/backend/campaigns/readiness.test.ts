import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { PUT as readyRoute } from "@/app/api/campaigns/[id]/members/me/ready/route"
import { GET as readinessRoute } from "@/app/api/campaigns/[id]/readiness/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { plays, type PlayDoc } from "@/features/campaigns/models/plays"
import type { ReadinessDto } from "@/features/campaigns/readiness/types"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { inviteLink, joinByInvite, rotateInvite } from "@/features/campaigns/server/invites"
import { removeMember } from "@/features/campaigns/server/members"
import { loadViewer } from "@/features/campaigns/server/journal/visibility"
import { endPlay } from "@/features/campaigns/server/plays/commands"
import { collect, outcomes, published } from "../telemetry/signals"
import { characters, op, read, setupWorld, world, type Handler } from "./world/fixture"
import { publish, state, U } from "./world/mocks"

vi.mock("@/lib/db", async () => (await import("./world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./world/mocks")).actor)

setupWorld()
beforeEach(collect)
const call = (route: unknown, as: string, body?: object) => {
    state.user = as
    return (route as Handler)(new NextRequest(`http://localhost/api/campaigns/${world.id}/x`, { method: body ? "PUT" : "GET", body: body && JSON.stringify(body) }), { params: Promise.resolve({ id: world.id }) })
}
const group = (as = U.gm) => read(call(readinessRoute, as)) as Promise<ReadinessDto>
const ready = (as = U.A, value = true, status = 200) => read(call(readyRoute, as, { ready: value }), status)
const sheet = (name: string, as = U.A) => read(characters("", "POST", { operation: op(), sheet: { name, level: 3 } }, { as })) as Promise<{ _id: string; revision: number }>
const isReady = async (memberId = world.a) => (await group()).members.find((row) => row.memberId === memberId)!.ready
const events = () => publish.mock.calls.filter(([, name]) => name === "campaigns.readiness.changed")
const ended = (reason: string) => published("dndicas_campaign_readiness_ended_total", { reason })

describe("estar pronto", () => {
    it("exige personagem, avisa o grupo e conta uma vez", async () => {
        const before = outcomes("lobby.ready").ok ?? 0
        expect((await ready(U.A, true, 409)).code).toBe("CHARACTER_REQUIRED")
        await sheet("Mira")
        expect((await group(U.A)).me).toMatchObject({ ready: false, characters: [{ name: "Mira", level: 3 }] })
        publish.mockClear()
        expect((await ready()).me).toMatchObject({ ready: true })
        await ready()
        expect(events()).toHaveLength(1)
        expect(events()[0]![0]).toHaveLength(3)
        expect(events()[0]![2]).toEqual({ campaignId: world.id })
        expect((outcomes("lobby.ready").ok ?? 0) - before).toBe(1)
        // Não liga ninguém à chamada nem mexe na mesa.
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
    })

    it("o mestre vê as fichas de todos; o jogador, só as próprias e quem está pronto", async () => {
        await sheet("Mira")
        await ready()
        const master = await group()
        expect(master.me).toBeNull()
        expect(master.members).toEqual([
            { memberId: world.a, ready: true, characters: [expect.objectContaining({ name: "Mira" })] },
            { memberId: world.b, ready: false, characters: [] },
        ])
        const other = await group(U.B)
        expect(other.members).toEqual([{ memberId: world.a, ready: true }, { memberId: world.b, ready: false }])
        expect(JSON.stringify(other)).not.toContain("Mira")
    })

    it("recusa mestre, estranho, simulação e campanha arquivada", async () => {
        await sheet("Mira")
        expect((await ready(U.gm, true, 403)).code).toBe("PLAYERS_ONLY")
        await ready(U.admin, true, 404)
        state.realUserId = U.gm
        expect((await ready(U.A, true, 403)).code).toBe("SIMULATED")
        state.realUserId = undefined
        await archiveCampaign(world.id, U.gm)
        await ready(U.A, true, 409)
    })
})

describe("deixar de estar pronto", () => {
    beforeEach(async () => void publish.mockClear())
    it("por escolha da pessoa", async () => {
        await sheet("Mira")
        await ready()
        const before = ended("player")
        await ready(U.A, false)
        await ready(U.A, false)
        expect(await isReady()).toBe(false)
        expect(ended("player") - before).toBe(1)
    })

    it("quando a ficha sai da mesa, sem depender das outras pessoas", async () => {
        const { _id, revision } = await sheet("Mira")
        await sheet("Tor", U.B)
        await ready()
        await ready(U.B)
        const before = ended("character")
        await read(characters(_id, "DELETE", undefined, { as: U.A, rev: revision }))
        expect(await isReady()).toBe(false)
        expect(await isReady(world.b)).toBe(true)
        expect(ended("character") - before).toBe(1)
        // Uma ficha nova não devolve a confirmação.
        await sheet("Lia")
        expect(await isReady()).toBe(false)
    })

    it("mudar a ficha ou ganhar outra não desfaz", async () => {
        const { _id, revision } = await sheet("Mira")
        await ready()
        await read(characters(_id, "PATCH", { name: "Mira Sol" }, { as: U.A, rev: revision }))
        await sheet("Lia")
        expect(await isReady()).toBe(true)
    })

    it("quando a partida termina, para todos; a importada do passado não conta", async () => {
        await sheet("Mira")
        await ready()
        const play = (over: object) => ({ _id: op(), campaignId: world.id, sessionId: op(), startedAt: Date.now() - 1000, revision: 1, operations: [], status: "active", ...over }) as unknown as PlayDoc
        await plays().insertOne(play({ status: "closed", origin: "import", endedAt: Date.now() + 60_000 }))
        expect(await isReady()).toBe(true)
        const active = play({})
        await plays().insertOne(active)
        await endPlay(await loadViewer(world.id, U.gm), String(active._id), op())
        expect(await isReady()).toBe(false)
        expect((await MemberModel.findById(world.a).lean())!.readiness).toBeUndefined()
        expect(events()).toHaveLength(2)
        await ready()
        expect(await isReady()).toBe(true)
    })

    it("ao sair: some da lista, e voltar recomeça", async () => {
        await sheet("Mira")
        await ready()
        const before = ended("left")
        await removeMember(world.id, U.A)
        expect((await group()).members.map((row) => row.memberId)).toEqual([world.b])
        expect(ended("left") - before).toBe(1)
        expect((await MemberModel.findById(world.a).lean())!.readiness).toBeUndefined()
    })
})

it("conta uma vez a desistência de quem nunca ficou pronto, e só a de quem saiu por conta própria", async () => {
    const count = () => published("dndicas_campaign_left_before_ready_total")
    const before = count()
    await sheet("Mira")
    await ready()
    await ready(U.A, false)
    await removeMember(world.id, U.A)
    expect(count() - before).toBe(0)
    const token = (await inviteLink(world.id, U.gm)).token ?? (await rotateInvite(world.id, U.gm)).token
    // Outra participação: o que valeu na anterior não conta.
    await joinByInvite(token!, U.A)
    await removeMember(world.id, U.A)
    await expect(removeMember(world.id, U.A)).rejects.toMatchObject({ status: 404 })
    expect(count() - before).toBe(1)
    await removeMember(world.id, U.gm, world.b)
    expect(count() - before).toBe(1)
})

describe("sair sem nunca ter confirmado", () => {
    const count = () => published("dndicas_campaign_left_before_ready_total")
    const HOUR = 3_600_000
    const play = (over: object = {}) => plays().insertOne({ _id: op(), campaignId: world.id, sessionId: op(), startedAt: Date.now(), endedAt: null, revision: 1, operations: [], status: "open", ...over } as unknown as PlayDoc)
    const roll = (memberId: string, createdAt = new Date()) => DiceRolls.collection.insertOne({ campaignId: world.id, operation: op(), rollId: op(), sequence: Math.random(), memberId, createdAt } as never)
    const leaves = async (as = U.A) => {
        const before = count()
        await removeMember(world.id, as)
        await expect(removeMember(world.id, as)).rejects.toMatchObject({ status: 404 })
        return count() - before
    }
    beforeEach(async () => {
        await DiceRolls.deleteMany({})
        await MemberModel.updateMany({ campaignId: world.id }, { $set: { joinedAt: new Date(Date.now() - HOUR) } })
    })

    it("quem jogou não conta; quem não conseguiu ficha e saiu, conta uma vez", async () => {
        await sheet("Mira")
        const id = op()
        await play({ _id: id })
        await endPlay(await loadViewer(world.id, U.gm), id, op())
        expect(await leaves()).toBe(0)
        // A mesma partida aconteceu com ela na campanha, mas sem personagem.
        expect(await leaves(U.B)).toBe(1)
    })
    it("sair com a partida aberta também é depois de jogar", async () => {
        await sheet("Mira")
        await play()
        expect(await leaves()).toBe(0)
    })
    it("retirar a ficha depois da partida não apaga que jogou", async () => {
        const { _id, revision } = await sheet("Mira")
        await play({ status: "closed", endedAt: Date.now() + 1 })
        await read(characters(_id, "DELETE", undefined, { as: U.A, rev: revision }))
        expect(await leaves()).toBe(0)
    })
    it("a partida que começou depois de a ficha sair não conta como jogada", async () => {
        const { _id, revision } = await sheet("Mira")
        await read(characters(_id, "DELETE", undefined, { as: U.A, rev: revision }))
        await play({ startedAt: Date.now() + HOUR })
        expect(await leaves()).toBe(1)
    })
    it("rolar dados na mesa basta, sem partida no Escudo; a rolagem de outra pessoa não vale", async () => {
        await roll(world.a)
        expect(await leaves()).toBe(0)
        expect(await leaves(U.B)).toBe(1)
    })
    it("o que foi jogado em outra participação ou importado do passado não vale", async () => {
        await sheet("Mira")
        await roll(world.a, new Date(Date.now() - 2 * HOUR))
        await play({ status: "closed", startedAt: Date.now() - 3 * HOUR, endedAt: Date.now() - 2 * HOUR })
        await play({ status: "closed", origin: "manual", startedAt: Date.now() - 3 * HOUR })
        await play({ status: "closed", origin: "import", endedAt: Date.now() + HOUR })
        expect(await leaves()).toBe(1)
    })
})

it("mostra ao jogador quantos preparados há, só quando o mestre oferece", async () => {
    expect((await group(U.A)).me!.pregens).toBe(0)
    await CampaignModel.updateOne({ _id: world.id }, { $set: { characterOptions: { create: true, link: true, pregens: false } } })
    expect((await group(U.A)).me!.pregens).toBeNull()
})
