import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET as scenesRoute } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { GET as tableRoute } from "@/app/api/campaigns/[id]/table/route"
import { POST as editTable } from "@/app/api/campaigns/[id]/table/commands/route"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { Places } from "@/features/campaigns/models/floors"
import { MapVersions } from "@/features/campaigns/models/maps"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Tokens } from "@/features/campaigns/models/tokens"
import { publicationOf } from "@/features/campaigns/scenes/publish"
import type { Library, Scene } from "@/features/campaigns/scenes/schema"
import { route as barriersRoute } from "@/features/campaigns/server/barriers"
import { tableListeners } from "@/features/campaigns/server/floors/hub"
import { draftTokens, tableTokens } from "@/features/campaigns/server/tokens"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
import { countedOutcomes } from "@/features/campaigns/models/counted-outcomes"
import { logger } from "@/lib/logger"
import { corridor } from "./barrier-fixture"
import { seedMap, seedScene, tableOf } from "./scene-fixture"
import { op, read, setupWorld, world } from "./world/fixture"
import { state, U } from "./world/mocks"
import { collect, outcomes } from "../telemetry/signals"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { SceneOperations } from "@/features/campaigns/models/scenes"

vi.mock("@/lib/db", async () => (await import("./world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), floorUsers: async () => Object.values(U) }))

setupWorld()
beforeEach(() => Promise.all([Scenes.deleteMany({}), Tokens.deleteMany({}), Barriers.deleteMany({}), Places.deleteMany({})]))

type Extra = { version?: number; selection?: number; revision?: number; body?: unknown; confirmed?: boolean; publication?: string; operation?: string }
async function scenes(path: string, method = "GET", { version, selection, revision = 1, body, confirmed, publication, operation = op() }: Extra = {}) {
    const table = await tableOf(world.id)
    const headers = { "X-Operation": operation, "If-Match": String(revision), "X-Table-Version": String(version ?? table?.version ?? 0), "X-Table-Selection": String(selection ?? table?.selection ?? 0), ...(confirmed ? { "X-Confirm-Exposure": "true" } : {}), ...(publication ? { "X-Publication": publication } : {}) }
    return scenesRoute(new NextRequest("http://localhost/", { method, headers, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ id: world.id, path: path.split("/").filter(Boolean) }) } as never)
}
const library = () => read(scenes("")) as Promise<Library>
const item = async (id: string) => (await library()).items.find((row) => row.id === id) as Scene
/** Comando numa cena com a revisão que a biblioteca mostra. */
const send = async (id: string, action: string, extra: Extra = {}) => scenes(`${id}/${action}`, "POST", { revision: (await Scenes.findById(id).lean())!.revision, ...extra })
const edit = async (id: string, body: object, extra: Extra = {}) => {
    const { name, mapId, mapVersionId, revision } = (await Scenes.findById(id).lean())!
    return scenes(id, "PATCH", { revision, body: { name, mapId, mapVersionId, ...body }, ...extra })
}
async function tokens(id: string | null, cmd?: object, as = U.gm): Promise<Response> {
    state.user = as
    const table = await tableOf(world.id)
    const version = id ? (await Scenes.findById(id).lean())!.revision : table!.version
    const req = new NextRequest("http://localhost/", { method: cmd ? "POST" : "GET", headers: { "X-Operation": op(), "If-Match": String(version) }, body: cmd ? JSON.stringify(cmd) : undefined })
    try {
        return await (id ? draftTokens : tableTokens)(req, { params: Promise.resolve({ id: world.id, sceneId: id ?? undefined, path: cmd ? ["commands"] : [] }) } as never)
    } finally {
        state.user = U.gm
    }
}
const board = (as = U.gm) => read(tokens(null, undefined, as)) as Promise<Board>
async function onTable(input: object, as = U.gm) {
    state.user = as
    const campaign = (await CampaignModel.findById(world.id).lean())!
    try {
        return await editTable(
            new NextRequest("http://localhost/", { method: "POST", headers: { "X-Operation": op(), "If-Match": String(campaign.table!.version), "X-Access-Version": String(campaign.accessVersion), "X-Scene": campaign.table!.activeScene!.sceneId }, body: JSON.stringify(input) }),
            { params: Promise.resolve({ id: world.id }) } as never,
        )
    } finally {
        state.user = U.gm
    }
}
const pseudo = (name: string, extra: object = {}) => ({ ...newToken({ kind: "pseudo", name }, randomUUID().replaceAll("-", "").slice(0, 24), 1, { x: 35, y: 35 }, 1), ...extra })
/** Rascunho de antes de salvar valer na hora: muda o token, a parede e o nome sem ir para a mesa. */
async function legacy(sceneId: string) {
    const token = pseudo("Vigia antigo"),
        graph = corridor()
    await Tokens.create({ campaignId: world.id, sceneId, id: token.id, live: null, base: null, draft: token })
    await Barriers.updateOne({ campaignId: world.id, sceneId }, { $set: { draft: graph, base: emptyGraph(), draftStamp: randomUUID() }, $setOnInsert: { live: emptyGraph(), stamp: "" } }, { upsert: true })
    return { token, graph }
}
/** O que o jogador recebe da mesa, inteiro. */
const playerSees = async () => {
    state.user = U.A
    const { version, activeScene } = (await read(tableRoute(new NextRequest("http://localhost/"), { params: Promise.resolve({ id: world.id }) } as never))) as { version: number; activeScene: { id: string; name: string } }
    state.user = U.gm
    const { items, barriers } = await board(U.A)
    return JSON.stringify({ version, activeScene, items, barriers })
}

it("sete cenas prontas ativam em um passo, e só preparar não mexe na mesa", async () => {
    const seeded = []
    for (const name of ["Praça", "Escada", "Taverna", "Ponte", "Forja", "Cripta", "Torre"]) seeded.push(await seedScene(world.id, name))
    expect((await library()).items.map((row) => row.state)).toEqual(Array(7).fill("ready"))
    for (const [i, scene] of seeded.entries()) {
        expect((await send(scene.id, "activate")).status).toBe(200)
        const { items, version } = await library()
        expect(version).toBe(i + 1)
        expect(items.filter((row) => row.state === "active").map((row) => row.id)).toEqual([scene.id])
    }
    const before = await tableOf(world.id)
    const other = seeded[0]!
    expect((await edit(other.id, { name: "Praça à noite" })).status).toBe(200)
    expect((await tokens(other.id, { action: "create", origin: { kind: "pseudo", name: "Guarda" }, position: { x: 35, y: 35 }, free: true })).status).toBe(200)
    await library()
    expect(await tableOf(world.id)).toEqual(before)
    expect((await item(other.id)).pending).toMatchObject({ tokens: { added: 1, changed: 0, removed: 0 }, conflict: false })
    expect((await item(other.id)).state).toBe("ready")
})

it("ativar a cena que já está na mesa não muda nada, nem com uma versão antiga", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    const { token } = await legacy(id)
    const before = await tableOf(world.id)
    expect((await send(id, "activate", { version: 0 })).status).toBe(200)
    expect(await tableOf(world.id)).toEqual(before)
    expect(await Tokens.findOne({ id: token.id }).lean()).toMatchObject({ live: null, draft: { name: "Vigia antigo" } })
})

it("diz o que falta em cada cena pendente, sem uma cena quebrada derrubar a lista", async () => {
    const ok = await seedScene(world.id, "Praça"),
        grid = await seedScene(world.id, "Sem grade", { calibrated: false }),
        lost = await seedScene(world.id, "Sem mapa")
    await MapVersions.deleteOne({ _id: lost.mapVersionId })
    const { items, broken } = await library()
    expect(broken).toEqual([{ id: lost.id, name: "Sem mapa", revision: 1 }])
    expect(Object.fromEntries(items.map((row) => [row.id, [row.state, row.missing]]))).toEqual({ [ok.id]: ["ready", []], [grid.id]: ["pending", [{ reason: "grid", sceneId: grid.id }]] })
    expect((await send(grid.id, "activate")).status).toBe(400)
    expect(await tableOf(world.id)).toBeFalsy()
})

it("o nome e o mapa salvos na cena da mesa chegam ao grupo na hora", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    const notices: unknown[] = []
    const listen = (notice: unknown) => void notices.push(notice)
    tableListeners.add(listen)
    try {
        expect((await edit(id, { name: "Praça em chamas" })).status).toBe(200)
    } finally {
        tableListeners.delete(listen)
    }
    expect(notices).toEqual([{ campaignId: world.id, kind: "scene", sceneId: id }])
    expect(await tableOf(world.id)).toMatchObject({ version: 1, activeScene: { name: "Praça em chamas" } })
    expect(await playerSees()).toContain("Praça em chamas")

    const map = await seedMap(world.id, "Ruínas")
    expect((await edit(id, { mapId: map.mapId, mapVersionId: map.mapVersionId })).status).toBe(200)
    expect(await tableOf(world.id)).toMatchObject({ version: 2, activeScene: { mapVersionId: map.mapVersionId, imageRevision: 2 } })
    expect((await item(id)).pending).toBeNull()

    const secret = await seedMap(world.id, "Segredo", { exposure: "master" })
    const link = { mapId: secret.mapId, mapVersionId: secret.mapVersionId }
    const refused = await edit(id, link)
    expect([refused.status, (await refused.json()).code]).toEqual([409, "MASTER_ONLY"])
    expect(await tableOf(world.id)).toMatchObject({ version: 2, activeScene: { mapVersionId: map.mapVersionId } })
    expect((await Scenes.findById(id).lean())!.mapVersionId).toBe(map.mapVersionId)
    const { stamp } = publicationOf({ id, mapVersionId: secret.mapVersionId, exposure: "master", mapName: "Segredo" }, undefined, { items: [], published: [] })
    expect((await edit(id, link, { confirmed: true, publication: stamp })).status).toBe(200)
    expect(await tableOf(world.id)).toMatchObject({ version: 3, activeScene: { mapVersionId: secret.mapVersionId } })
})

it("uma janela que via a cena guardada não expõe o que salva depois que ela entra na mesa", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    const before = await playerSees()
    const command = { action: "create", origin: { kind: "pseudo", name: "Segredo" }, position: { x: 35, y: 35 }, free: true }
    const wall = barriersRoute(
        new NextRequest("http://localhost/", { method: "POST", headers: { "X-Operation": op(), "If-Match": "1", "X-Access-Version": "1" }, body: JSON.stringify({ action: "replace", stamp: "", graph: corridor() }) }),
        { params: Promise.resolve({ id: world.id, sceneId: id, path: ["commands"] }) } as never,
    )
    for (const res of [await tokens(id, command), await edit(id, { name: "Segredo" }, { version: 0 }), await wall]) expect([res.status, (await res.json()).code]).toEqual([409, "SCENE_ON_TABLE"])
    expect(await playerSees()).toBe(before)
    expect(await Tokens.countDocuments({})).toBe(0)
})

it("nada promove um rascunho antigo sozinho: ler, renomear, editar paredes ou reativar", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    const { token, graph } = await legacy(id)
    const hidden = async () => {
        const seen = await playerSees()
        expect(seen).not.toContain("Vigia antigo")
        expect(seen).not.toContain(graph.doors[0]!.id)
        expect(await Tokens.findOne({ id: token.id }).lean()).toMatchObject({ live: null, draft: { name: "Vigia antigo" } })
        expect((await Barriers.findOne({ sceneId: id }).lean())!.draft).toBeTruthy()
    }
    const row = await item(id)
    expect(row).toMatchObject({ state: "active", pending: { tokens: { added: 1 }, walls: expect.any(Number), doors: 1, conflict: false } })
    await hidden()
    expect((await edit(id, { name: "Praça nova" })).status).toBe(200)
    await hidden()
    // O editor mostra e grava o que está em jogo, não o que ficou guardado.
    const editing = (await read(tokens(id))) as Board
    expect([editing.items, editing.barriers?.graph?.doors]).toEqual([[], []])
    const next = corridor()
    expect((await onTable({ kind: "barriers", cmd: { action: "replace", stamp: editing.barriers!.stamp, graph: next } })).status).toBe(200)
    expect((await board()).barriers?.graph?.doors.map((door) => door.id)).toEqual([next.doors[0]!.id])
    await hidden()
    expect((await send(id, "activate")).status).toBe(200)
    await hidden()
})

it("as diferenças guardadas só saem dali por escolha do mestre: aplicar, copiar ou descartar", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    const { token, graph } = await legacy(id)
    const before = await playerSees()

    const copy = (await read(send(id, "duplicate"), 201)).id as string
    expect(await playerSees()).toBe(before)
    expect((await Tokens.find({ sceneId: copy }).lean()).map((row) => row.live?.name)).toEqual(["Vigia antigo"])
    expect((await Barriers.findOne({ sceneId: copy }).lean())!.live.doors).toHaveLength(1)
    expect((await item(copy)).state).toBe("ready")

    expect((await send(id, "discard-pending")).status).toBe(200)
    expect(await playerSees()).toBe(before)
    expect((await item(id)).pending).toBeNull()
    expect(await Tokens.countDocuments({ sceneId: id })).toBe(await Tokens.countDocuments({ id: token.id }))

    await Tokens.deleteMany({ sceneId: id })
    const second = await legacy(id)
    expect((await send(id, "apply")).status).toBe(200)
    expect(await tableOf(world.id)).toMatchObject({ version: 1 })
    expect((await Tokens.findOne({ id: second.token.id }).lean())!.live).toMatchObject({ name: "Vigia antigo" })
    expect((await board()).barriers?.graph?.doors.map((door) => door.id)).toEqual([second.graph.doors[0]!.id])
    expect(second.graph.doors[0]!.id).not.toBe(graph.doors[0]!.id)
    expect((await item(id)).pending).toBeNull()
    // Fora da mesa não há o que resolver.
    expect((await send(copy, "apply")).status).toBe(409)
})

it("com conflito, aplicar é recusado, e a cópia leva o que estava guardado sem mudar a mesa", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    const live = pseudo("Guarda"),
        at = (x: number) => ({ ...live, position: { x, y: 35 } })
    await Tokens.create({ campaignId: world.id, sceneId: id, id: live.id, live: at(105), base: live, draft: at(175) })
    const before = await playerSees()
    expect((await item(id)).pending).toMatchObject({ tokens: { changed: 1 }, conflict: true })
    expect((await send(id, "apply")).status).toBe(409)
    expect(await playerSees()).toBe(before)
    const copy = (await read(send(id, "duplicate"), 201)).id as string
    expect((await Tokens.findOne({ sceneId: copy }).lean())!.live!.position.x).toBe(175)
    expect(await playerSees()).toBe(before)
})

it("o que está oculto na cena da mesa continua fora da resposta do jogador", async () => {
    const { id } = await seedScene(world.id, "Praça")
    await send(id, "activate")
    expect((await onTable({ kind: "tokens", cmd: { action: "create", origin: { kind: "pseudo", name: "Assassino" }, position: { x: 35, y: 35 }, free: true } })).status).toBe(200)
    expect((await board()).items).toEqual([expect.objectContaining({ name: "Assassino", hidden: true })])
    const secret = corridor(false, true)
    expect((await onTable({ kind: "barriers", cmd: { action: "replace", stamp: (await board()).barriers!.stamp, graph: secret } })).status).toBe(200)
    const seen = await playerSees()
    expect(seen).not.toContain("Assassino")
    expect(seen).not.toContain(secret.doors[0]!.id)
    expect((await item(id)).pending).toBeNull()
})

it("um andar novo entra sozinho no lugar que está na mesa, e trocar de andar não a reinicia", async () => {
    const [terreo, porao, torre] = [await seedScene(world.id, "Térreo"), await seedScene(world.id, "Porão"), await seedScene(world.id, "Torre", { exposure: "master" })]
    const floor = (scene: { id: string }, name: string, elevation: number) => ({ sceneId: scene.id, name, elevation })
    const place = await Places.create({ campaignId: world.id, name: "Casa", unit: "m", createdBy: U.gm, operation: op(), revision: 1, floors: [floor(porao, "Porão", -3), floor(terreo, "Térreo", 0)] } as never)
    // O outro andar tem uma preparação: na primeira ativação ele entra junto.
    const token = pseudo("Rato")
    await Tokens.create({ campaignId: world.id, sceneId: porao.id, id: token.id, live: null, base: null, draft: token })
    expect((await send(terreo.id, "activate")).status).toBe(200)
    expect((await tableOf(world.id))!.floors!.map((row) => row.sceneId)).toEqual([porao.id, terreo.id])
    expect((await Tokens.findOne({ id: token.id }).lean())!.live).toMatchObject({ name: "Rato" })
    expect(Object.fromEntries((await library()).items.map((row) => [row.name, row.state]))).toEqual({ "Térreo": "active", "Porão": "floor", Torre: "ready" })

    await legacy(porao.id)
    expect((await send(porao.id, "activate")).status).toBe(200)
    expect(await tableOf(world.id)).toMatchObject({ version: 1, activeScene: { sceneId: porao.id } })
    expect((await item(porao.id)).pending).toBeTruthy()

    await Places.updateOne({ _id: place._id }, { $push: { floors: floor(torre, "Torre", 6) } })
    const refused = await send(torre.id, "activate")
    expect([refused.status, (await refused.json()).code]).toEqual([409, "MASTER_ONLY"])
    const { stamp } = publicationOf(await item(torre.id), (await Places.findById(place._id).lean()) as never, await library())
    expect((await send(torre.id, "activate", { confirmed: true, publication: stamp })).status).toBe(200)
    expect(await tableOf(world.id)).toMatchObject({ version: 2, activeScene: { sceneId: torre.id } })
    expect((await tableOf(world.id))!.floors).toHaveLength(3)
    // O rascunho antigo do porão continua esperando a decisão do mestre.
    expect((await item(porao.id)).pending).toBeTruthy()
})

it("um pedido atrasado não desfaz a troca de andar que veio depois dele", async () => {
    const [terreo, porao, torre] = [await seedScene(world.id, "Térreo"), await seedScene(world.id, "Porão"), await seedScene(world.id, "Torre")]
    await Places.create({ campaignId: world.id, name: "Casa", unit: "m", createdBy: U.gm, operation: op(), revision: 1, floors: [porao, terreo, torre].map(({ id }, i) => ({ sceneId: id, name: `Andar ${i}`, elevation: i })) } as never)
    await send(terreo.id, "activate")
    const { selection, version } = await library()
    // Duas abas partiram da mesma tela. A Torre chegou primeiro.
    expect((await send(torre.id, "activate", { selection })).status).toBe(200)
    const late = await send(porao.id, "activate", { selection })
    expect([late.status, (await late.json()).code]).toEqual([409, "SCENE_CONFLICT"])
    expect(await tableOf(world.id)).toMatchObject({ version, activeScene: { sceneId: torre.id } })
    // Voltar ao Térreo não revalida o pedido antigo: a seleção só avança.
    expect((await send(terreo.id, "activate")).status).toBe(200)
    expect((await send(porao.id, "activate", { selection })).status).toBe(409)
    expect((await library()).selection).toBe(selection + 2)
    // Um andar que saiu da tela não vale nem sem dizer a seleção.
    const blind = scenesRoute(
        new NextRequest("http://localhost/", { method: "POST", headers: { "X-Operation": op(), "If-Match": "1", "X-Table-Version": String(version) } }),
        { params: Promise.resolve({ id: world.id, path: [porao.id, "activate"] }) } as never,
    )
    expect((await blind).status).toBe(409)
})

it("o desfecho de um pedido sem resposta é definitivo: valeu, ou não vale mais", async () => {
    const [a, b] = [await seedScene(world.id, "Praça"), await seedScene(world.id, "Escada")]
    const [done, lost] = [op(), op()]
    await send(a.id, "activate", { operation: done })
    const settle = async (operation: string) => read(scenes("settle", "POST", { operation }))
    expect(await settle(done)).toEqual({ applied: true })
    for (let i = 0; i < 2; i++) expect(await settle(lost)).toEqual({ applied: false })
    // O pedido ainda estava a caminho: chega depois da resposta e não troca mais a mesa.
    expect((await send(b.id, "activate", { operation: lost })).status).toBe(409)
    expect((await tableOf(world.id))!.activeScene!.sceneId).toBe(a.id)
    // Os dois ao mesmo tempo contam a mesma história.
    const racing = op()
    const [answer, { applied }] = await Promise.all([send(b.id, "activate", { operation: racing }), settle(racing) as Promise<{ applied: boolean }>])
    expect(answer.status).toBe(applied ? 200 : 409)
    expect((await tableOf(world.id))!.activeScene!.sceneId).toBe(applied ? b.id : a.id)
    state.user = U.A
    expect((await scenes("settle", "POST")).status).toBe(403)
    state.user = U.gm
})

describe("um pedido, um desfecho, mesmo com o processo reiniciado (DND-108)", () => {
    /** Outro processo: nada do que o medidor guardou em memória continua. As contagens, que já saíram, seguem as mesmas. */
    async function restarted() {
        vi.resetModules()
        const route = (await import("@/app/api/campaigns/[id]/scenes/[[...path]]/route")).POST
        return async (path: string, operation: string, { version, revision = 1 }: Extra = {}) => {
            const table = await tableOf(world.id)
            const headers = { "X-Operation": operation, "If-Match": String(revision), "X-Table-Version": String(version ?? table?.version ?? 0), "X-Table-Selection": String(table?.selection ?? 0) }
            return route(new NextRequest("http://localhost/", { method: "POST", headers }), { params: Promise.resolve({ id: world.id, path: path.split("/") }) } as never)
        }
    }
    const since = (operation: string) => {
        const before = outcomes(operation)
        return () => Object.fromEntries(Object.entries(outcomes(operation)).map(([key, value]) => [key, value - (before[key] ?? 0)]).filter(([, value]) => value))
    }

    it("o cancelamento vale pela recusa que chega depois, antes e depois do reinício", async () => {
        collect()
        const a = await seedScene(world.id, "Praça")
        const gained = since("scene.activate")
        const lost = op()
        for (let i = 0; i < 2; i++) expect(await read(scenes("settle", "POST", { operation: lost }))).toEqual({ applied: false })
        expect((await send(a.id, "activate", { operation: lost })).status).toBe(409)
        expect((await (await restarted())(`${a.id}/activate`, lost)).status).toBe(409)
        expect(gained()).toEqual({ cancelled: 1 })
        // Só o cancelamento gravado, sem a marca da medição: continua valendo pelo pedido.
        await countedOutcomes().deleteMany({})
        expect((await send(a.id, "activate", { operation: lost })).status).toBe(409)
        expect(gained()).toEqual({ cancelled: 1 })
    })

    it("com a coleta desligada, resolver, recusar e desistir respondem igual e não gravam marca", async () => {
        collect()
        const a = await seedScene(world.id, "Praça")
        const gained = [since("scene.activate"), since("scene.expose")]
        const lost = op()
        await countedOutcomes().deleteMany({})
        telemetry.configure({ enabled: false })
        try {
            expect(await read(scenes("settle", "POST", { operation: lost }))).toEqual({ applied: false })
            const exists = vi.spyOn(SceneOperations, "exists")
            expect((await send(a.id, "activate", { operation: lost })).status).toBe(409)
            expect((await send(a.id, "activate", { version: 99 })).status).toBe(409)
            expect(exists).not.toHaveBeenCalled()
            expect(await read(scenes("dismiss", "POST"))).toEqual({ dismissed: true })
            expect(await countedOutcomes().countDocuments({})).toBe(0)
        } finally {
            collect()
        }
        expect(gained.map((read) => read())).toEqual([{}, {}])
    })

    it("a recusa vale pelo cancelamento que chega depois, também em outro processo", async () => {
        collect()
        const a = await seedScene(world.id, "Praça")
        const gained = since("scene.activate")
        const refused = op()
        expect((await send(a.id, "activate", { operation: refused, version: 99 })).status).toBe(409)
        const other = await restarted()
        expect(await read(other("settle", refused))).toEqual({ applied: false })
        expect(gained()).toEqual({ conflict: 1 })
        // O outro processo conta de verdade: um pedido diferente aparece.
        expect((await other(`${a.id}/activate`, op(), { version: 99 })).status).toBe(409)
        expect(gained()).toEqual({ conflict: 2 })
        expect((await send(a.id, "activate")).status).toBe(200)
        expect(gained()).toEqual({ conflict: 2, ok: 1 })
    })

    it("desistir da pergunta de exposição conta uma vez por pergunta, só pelo mestre e sem tocar na mesa", async () => {
        collect()
        const table = await tableOf(world.id)
        const [expose, activate] = [since("scene.expose"), since("scene.activate")]
        const question = op()
        // O aviso foi processado e a resposta se perdeu: ele chega de novo, junto e depois de um reinício.
        for (const response of await Promise.all([1, 2, 3].map(() => scenes("dismiss", "POST", { operation: question })))) expect(response.status).toBe(200)
        expect((await (await restarted())("dismiss", question)).status).toBe(200)
        expect(expose()).toEqual({ cancelled: 1 })
        expect((await scenes("dismiss", "POST", { operation: op() })).status).toBe(200)
        expect(expose()).toEqual({ cancelled: 2 })
        expect((await scenes("dismiss", "POST", { operation: "sem-identificador" })).status).toBe(400)
        state.user = U.A
        expect((await scenes("dismiss", "POST")).status).toBe(403)
        state.user = U.gm
        expect(expose()).toEqual({ cancelled: 2 })
        expect(activate()).toEqual({})
        expect(await tableOf(world.id)).toEqual(table)
    })
})

it("registra cada atualização da cena na mesa, e nada quando ela está guardada", async () => {
    const a = await seedScene(world.id, "Praça"),
        b = await seedScene(world.id, "Escada")
    await send(a.id, "activate")
    const info = vi.spyOn(logger, "info")
    try {
        await edit(b.id, { name: "Escadaria" })
        await edit(a.id, { name: "Praça velha" })
        await edit(a.id, { name: "Tarde" }, { version: 0 })
        await onTable({ kind: "barriers", cmd: { action: "replace", stamp: "", graph: corridor() } })
        await onTable({ kind: "tokens", cmd: { action: "create", origin: { kind: "pseudo", name: "Jogo" }, position: { x: 35, y: 35 }, free: true } })
        const rows = info.mock.calls.map(([row]) => row as unknown as Record<string, unknown>).filter((row) => row.operation === "cenas/atualizar-ativa")
        expect(rows.map((row) => row.result)).toEqual(["success", "conflict", "success"])
        for (const row of rows) expect(Object.keys(row).sort()).toEqual(["environment", "module", "ms", "operation", "result", "version"])
    } finally {
        info.mockRestore()
    }
})

it("jogador não prepara nem ativa cena, e a biblioteca segue só do mestre", async () => {
    const { id } = await seedScene(world.id, "Praça")
    state.user = U.A
    for (const res of [await scenes(""), await scenes(`${id}/activate`, "POST"), await scenes(`${id}/apply`, "POST"), await scenes(`${id}/discard-pending`, "POST")]) expect(res.status).toBe(403)
    state.user = U.gm
    expect(await tableOf(world.id)).toBeFalsy()
})
