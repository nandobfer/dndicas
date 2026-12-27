import { randomBytes } from "node:crypto"
import { Types } from "mongoose"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import { plays } from "@/features/campaigns/models/plays"
import { admit, roster } from "@/features/campaigns/server/call/access"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { roomProjection, snapshot } from "@/features/campaigns/server/combat-dto"
import { commitRoll } from "@/features/campaigns/server/dice-rolls"
import { applyWave, revealUnits, startEncounter } from "@/features/campaigns/server/encounters/start"
import { floorRoute } from "@/features/campaigns/server/floors/route"
import { transition } from "@/features/campaigns/server/floors/transitions"
import { historyRoute } from "@/features/campaigns/server/history/route"
import { inviteLink, joinByInvite, previewInvite, rotateInvite } from "@/features/campaigns/server/invites"
import { commitPlayback, playbackRoute } from "@/features/campaigns/server/map-playback"
import { registerPlay } from "@/features/campaigns/server/plays/closing"
import { startPlay } from "@/features/campaigns/server/plays/commands"
import { execute } from "@/features/campaigns/server/recordings/commands"
import { deliver, transfer, undo } from "@/features/campaigns/server/rewards/commands"
import { runSceneCommand } from "@/features/campaigns/server/scenes"
import { tableRoute } from "@/features/campaigns/server/table"
import { tools } from "@/features/campaigns/server/tools"
import { P } from "../plan/build"
import { addEntry, addNpc, caller, characters, op, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { clear, seed, type Seeded } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn(), scheduleRecordings: vi.fn() }))
vi.mock("@/lib/integrations/deployment", () => ({ deployment: () => ({ origin: "https://teste.local", instance: "teste" }) }))
vi.mock("@/features/perfix/server/access", async () => {
    const { state } = await import("../world/mocks")
    const access = async () => ({ userId: state.user, realUserId: state.user })
    return { requireAccess: access, resolveAccess: access, requirePermissions: () => {} }
})

let token: string
const ID = "c".repeat(24)
let s: Seeded
const setKind = (update: object) => CampaignModel.collection.updateOne({ _id: new Types.ObjectId(world.id) }, update)
setupWorld()
beforeEach(async () => {
    await clear()
    s = await seed()
    // O tipo não muda pelo modelo: uma campanha jogada nunca vira aventura. Aqui ele é posto direto no banco.
    token = randomBytes(32).toString("base64url")
    await setKind({ $set: { kind: "adventure", "invite.token": token } })
})

const master = () => ({ campaignId: world.id, userId: U.gm, status: "active" as const, kind: "adventure" as const })
const actor = { id: U.gm, realUserId: U.gm }
const room = () => ({ id: world.id, sceneId: s.scene, version: 1, accessVersion: 1 })
const night = P("Noite 1")
/** Nada chega a ler o conteúdo do pedido: a recusa vem antes. */
const anything = {} as never

const services: Record<string, () => Promise<unknown>> = {
    "ver o convite": () => inviteLink(world.id, U.gm),
    "renovar o convite": () => rotateInvite(world.id, U.gm),
    "conferir um convite": () => previewInvite(token, U.admin),
    "entrar por convite": () => joinByInvite(token, U.admin),
    "iniciar a partida": () => startPlay(master(), night, op()),
    "registrar uma sessão jogada": () => registerPlay(master(), { startedAt: 1 } as never, op()),
    "publicar cena na mesa": () => runSceneCommand({ campaignId: world.id, actor: U.gm, action: "activate", target: s.scene, revision: 0, expected: null, operation: op() }),
    "ler o combate": () => snapshot(world.id, U.gm),
    "entrar na sala da mesa": () => roomProjection(room(), U.gm),
    "iniciar encontro": () => startEncounter(master(), night, s.fight, 7, anything),
    "trazer reforço": () => applyWave(master(), night, s.fight, 7, anything),
    "revelar criaturas": () => revealUnits(master(), night, s.fight, 7, anything),
    "entregar recompensa": () => deliver(master(), s.guide, 0, op(), anything),
    "transferir recompensa": () => transfer(master(), s.guide, 0, op(), anything),
    "desfazer entrega": () => undo(master(), s.guide, op(), 0, op(), false),
    "rolar dados": () => commitRoll(room(), actor, { operation: op(), terms: [{ dice: "d6", quantity: 1 }], mode: "normal", modifierParts: [] }),
    "mudar de andar": () => transition(world.id, actor, { version: 1 }, anything),
    "controlar o vídeo do mapa": () => commitPlayback(world.id, { userId: U.gm }, { operation: op(), sceneId: s.scene, revision: 0, cmd: { action: "play" } }),
    "ver a chamada": () => roster(world.id, U.gm),
    "entrar na chamada": () => admit(world.id, U.gm, 1, Date.now() + 60000, 1),
    "gravar a sessão": () => execute(world.id, U.gm, "start", { operation: op(), revision: 0 }),
}
const call = (section: string, route: unknown, path = "", method = "GET", body?: unknown) => () => caller(section, route as Handler)(path, method, body)
const routes: Record<string, () => Promise<Response>> = {
    "abrir a mesa": call("table", tableRoute),
    "ver os andares da mesa": call("floors", floorRoute),
    "escolher um andar": call("floors", floorRoute, "", "POST", { sceneId: ID }),
    "ver o vídeo da mesa": call("playback", playbackRoute),
    "usar as ferramentas da mesa": call("tools", tools, `gestures/${ID}`),
    "criar personagem de jogador": () => characters("", "POST", { operation: op(), sheet: { name: "Lia" } }),
    "reconstruir o que o grupo jogou": call("history", historyRoute, "estimate", "POST", {}),
}

describe("uma aventura não é jogada", () => {
    it.each(Object.keys(services))("recusa %s", async (name) => {
        await expect(services[name]!()).rejects.toMatchObject({ code: "ADVENTURE_ONLY" })
    })

    it.each(Object.keys(routes))("recusa %s", async (name) => {
        const res = await routes[name]!()
        const json = await res.json()
        expect(json, JSON.stringify(json)).toMatchObject({ code: "ADVENTURE_ONLY" })
        expect(res.status).toBe(409)
    })

    it("parecer uma one-shot não libera nada (DND-182)", async () => {
        await setKind({ $set: { format: "one_shot" } })
        for (const [name, run] of Object.entries(services)) await expect(run(), name).rejects.toMatchObject({ code: "ADVENTURE_ONLY" })
        for (const [name, run] of Object.entries(routes)) expect((await run()).status, name).toBe(409)
    })

    it("a recusa não deixa nada para trás", async () => {
        const before = await plays().countDocuments({ campaignId: world.id })
        await services["iniciar a partida"]!().catch(() => null)
        await services["publicar cena na mesa"]!().catch(() => null)
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(before)
        expect((await CampaignModel.findById(world.id).lean())!.table?.activeScene ?? null).toBeNull()
    })

    it("a preparação continua editável, até ela ser arquivada", async () => {
        expect((await addEntry({ title: "Novo aliado" })).id).toBeTruthy()
        expect((await addNpc("Lobo")).id).toBeTruthy()
        await archiveCampaign(world.id, U.gm)
        await addNpc("Urso", {}, 409)
    })

    it("a campanha comum segue como antes", async () => {
        await setKind({ $unset: { kind: 1 } })
        expect(await inviteLink(world.id, U.gm)).toEqual({ token })
        const res = await tableRoute(new NextRequest("http://localhost/"), { params: Promise.resolve({ id: world.id }) } as never)
        expect(res.status).toBe(200)
    })
})
