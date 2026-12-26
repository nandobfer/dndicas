import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { PUT as readyRoute } from "@/app/api/campaigns/[id]/members/me/ready/route"
import { POST as leaveRoute } from "@/app/api/campaigns/[id]/leave/route"
import { GET as readinessRoute } from "@/app/api/campaigns/[id]/readiness/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { plays, type PlayDoc } from "@/features/campaigns/models/plays"
import { Npcs } from "@/features/campaigns/models/preparation"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import type { ReadinessDto } from "@/features/campaigns/readiness/types"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { inviteLink, joinByInvite, rotateInvite } from "@/features/campaigns/server/invites"
import { removeMember } from "@/features/campaigns/server/members"
import { loadViewer } from "@/features/campaigns/server/journal/visibility"
import { endPlay } from "@/features/campaigns/server/plays/commands"
import { collect, outcomes, published } from "../telemetry/signals"
import { addNpc, characters, op, read, setupWorld, world, type Handler } from "./world/fixture"
import { publish, state, U } from "./world/mocks"

vi.mock("@/lib/db", async () => (await import("./world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./world/mocks")).actor)
/** A saída responde sem esperar a medição: os testes esperam por ela aqui. */
const measurements = vi.hoisted(() => [] as Promise<void>[])
vi.mock("@/features/campaigns/server/readiness", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/readiness")>()
    return {
        ...real,
        countLeaving: (ended: Parameters<typeof real.countLeaving>[0]) => {
            const measured = real.countLeaving(ended)
            measurements.push(measured)
            return measured
        },
    }
})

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

describe("sair sem nunca ter confirmado", () => {
    const left = (character: string) => published("dndicas_campaign_left_before_ready_total", { character })
    const HOUR = 3_600_000
    const ago = (hours: number) => new Date(Date.now() - hours * HOUR)
    const roll = (memberId: string, createdAt = new Date()) => DiceRolls.collection.insertOne({ campaignId: world.id, operation: op(), rollId: op(), sequence: Math.random(), memberId, createdAt } as never)
    /** O que a saída somou em cada caso. */
    const counted = async (run: () => Promise<unknown>) => {
        const before = [left("none"), left("had")]
        await run()
        await Promise.all(measurements.splice(0))
        return { none: left("none") - before[0]!, had: left("had") - before[1]! }
    }
    const leaves = (as = U.A) =>
        counted(async () => {
            await removeMember(world.id, as)
            await expect(removeMember(world.id, as)).rejects.toMatchObject({ status: 404 })
        })
    const back = async () => joinByInvite(((await inviteLink(world.id, U.gm)).token ?? (await rotateInvite(world.id, U.gm)).token)!, U.A)
    const nothing = { none: 0, had: 0 },
        without = { none: 1, had: 0 },
        undetermined = { none: 0, had: 1 }
    beforeEach(async () => {
        await DiceRolls.deleteMany({})
        await MemberModel.updateMany({ campaignId: world.id }, { $set: { joinedAt: ago(1) } })
    })

    it("quem nem personagem teve conta uma vez, como saída sem personagem; ser removido não conta", async () => {
        expect(await leaves()).toEqual(without)
        expect(await counted(() => removeMember(world.id, U.gm, world.b))).toEqual(nothing)
    })
    it("quem já ficou pronto não conta; em outra participação, recomeça", async () => {
        await sheet("Mira")
        await ready()
        await ready(U.A, false)
        expect(await leaves()).toEqual(nothing)
        await back()
        expect(await leaves()).toEqual(undetermined)
    })
    it("com ficha e sem rolagem nem partida registrada, não dá para dizer que desistiu", async () => {
        await sheet("Mira")
        expect(await leaves()).toEqual(undetermined)
    })
    it("retirar a ficha antes de sair não a transforma em quem nunca teve", async () => {
        const { _id, revision } = await sheet("Mira")
        await read(characters(_id, "DELETE", undefined, { as: U.A, rev: revision }))
        expect(await leaves()).toEqual(undetermined)
    })
    it("retirar, haver partida, reabrir e sair: a partida jogada sem ela não a faz passar por quem jogou", async () => {
        const sourceSheetId = await CharacterSheet.create({ userId: U.A, name: "Mira", slug: op() }).then(({ _id }) => String(_id))
        const linkSheet = () => read(characters("", "POST", { operation: op(), sourceSheetId }, { as: U.A })) as Promise<{ _id: string; revision: number }>
        const first = await linkSheet()
        await read(characters(first._id, "DELETE", undefined, { as: U.A, rev: first.revision }))
        const id = op()
        await plays().insertOne({ _id: id, campaignId: world.id, sessionId: op(), startedAt: Date.now(), endedAt: null, revision: 1, operations: [], status: "open" } as unknown as PlayDoc)
        await endPlay(await loadViewer(world.id, U.gm), id, op())
        expect((await linkSheet())._id).toBe(first._id)
        expect(await leaves()).toEqual(undetermined)
    })
    it("quem rolou dados na mesa jogou; a rolagem de outra pessoa não vale", async () => {
        await roll(world.a)
        expect(await leaves()).toEqual(nothing)
        expect(await leaves(U.B)).toEqual(without)
    })
    it("a ficha e a rolagem de uma participação anterior não valem nesta", async () => {
        const { _id, revision } = await sheet("Mira")
        await read(characters(_id, "DELETE", undefined, { as: U.A, rev: revision }))
        await roll(world.a)
        await leaves()
        await back()
        expect(await leaves()).toEqual(without)
    })
    it("quem controlava um NPC podia jogar sem ficha", async () => {
        const { id } = await addNpc("Lobo")
        await Npcs.updateOne({ _id: id }, { $set: { controllerMemberId: world.a } })
        expect(await leaves()).toEqual(undetermined)
    })
    it("a leitura da medição falha: a pessoa sai do mesmo jeito, só a amostra se perde", async () => {
        const failing = vi.spyOn(DiceRolls.collection, "findOne").mockRejectedValue(new Error("tempo esgotado"))
        try {
            expect(await leaves()).toEqual(nothing)
            expect(failing).toHaveBeenCalledOnce()
        } finally {
            failing.mockRestore()
        }
        expect(await MemberModel.findById(world.a).lean()).toMatchObject({ status: "left" })
        expect((await group()).members.map((row) => row.memberId)).toEqual([world.b])
    })
    it("a leitura da medição não responde: a saída já foi confirmada, e a amostra chega depois", async () => {
        let answer!: (row: null) => void
        const stuck = vi.spyOn(DiceRolls.collection, "findOne").mockReturnValue(new Promise<null>((resolve) => (answer = resolve)))
        try {
            const counts = await counted(async () => {
                const before = left("none")
                state.user = U.A
                const req = new NextRequest(`http://localhost/api/campaigns/${world.id}/leave`, { method: "POST" })
                expect(await read((leaveRoute as unknown as Handler)(req, { params: Promise.resolve({ id: world.id }) }))).toEqual({ status: "left" })
                expect(await MemberModel.findById(world.a).lean()).toMatchObject({ status: "left" })
                await vi.waitFor(() => expect(stuck).toHaveBeenCalledOnce())
                expect(left("none")).toBe(before)
                answer(null)
            })
            expect(counts).toEqual(without)
        } finally {
            stuck.mockRestore()
        }
    })
})

it("mostra ao jogador quantos preparados há, só quando o mestre oferece", async () => {
    expect((await group(U.A)).me!.pregens).toBe(0)
    await CampaignModel.updateOne({ _id: world.id }, { $set: { characterOptions: { create: true, link: true, pregens: false } } })
    expect((await group(U.A)).me!.pregens).toBeNull()
})
