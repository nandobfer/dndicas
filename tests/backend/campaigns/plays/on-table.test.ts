import { beforeEach, expect, it, vi } from "vitest"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { CampaignModel } from "@/features/campaigns/models"
import { MapAssets } from "@/features/campaigns/models/maps"
import { plays } from "@/features/campaigns/models/plays"
import { SceneOperations, Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { Tokens } from "@/features/campaigns/models/tokens"
import type { PlayDto, PlayStateDto } from "@/features/campaigns/play/dto"
import { publicationStamp } from "@/features/campaigns/scenes/publish"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { newToken } from "@/features/campaigns/tokens/schema"
import { logger } from "@/lib/logger"
import { add, P, plan } from "../plan/build"
import { seedScene, tableOf } from "../scene-fixture"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), floorUsers: async () => Object.values(U) }))

setupWorld()
type Seeded = Awaited<ReturnType<typeof seedScene>>
let praca: Seeded, escada: Seeded, segredo: Seeded, play: string
const api = caller("plays", playsRoute as unknown as Handler)
const load = () => read(api(play)) as Promise<PlayDto>
const version = async () => (await tableOf(world.id))?.version ?? 0
/** O que a tela do Escudo mostra ao pedir: a cena da mesa ligada à do roteiro, e a mesa de agora. */
const shown = async (name: string) => {
    const link = { Mercado: praca, Torre: escada, Tumba: segredo, Conversa: escada }[name]?.id ?? "c00000000000000000000009"
    const table = await tableOf(world.id)
    return { scene: { id: link, revision: (await Scenes.findById(link).lean())?.revision ?? 1 }, tableVersion: table?.version ?? 0, tableSelection: table?.selection ?? 0 }
}
const activeScene = async () => (await tableOf(world.id))?.activeScene?.sceneId
/** Põe a cena em jogo pelo Escudo, levando o mapa ligado a ela. */
async function onTable(name: string, over: { scene?: { id: string; revision: number }; tableVersion?: number; tableSelection?: number; confirmed?: boolean; publication?: string } = {}, { status = 200, operation = op(), as = U.gm, rev }: { status?: number; operation?: string; as?: string; rev?: number } = {}) {
    const revision = rev ?? (await plays().findOne({ _id: play }))!.current.revision
    return read(api(`${play}/current`, "POST", { sceneId: P(name), sceneRevision: null, activate: { ...(await shown(name)), ...over } }, { rev: revision, operation, as }), status) as Promise<PlayStateDto & { code: string }>
}
beforeEach(async () => {
    await Promise.all([plays().deleteMany({}), sessionBlocks().deleteMany({}), sessionPreps().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), Scenes.deleteMany({}), Tokens.deleteMany({})])
    praca = await seedScene(world.id, "Praça")
    escada = await seedScene(world.id, "Escada")
    segredo = await seedScene(world.id, "Cripta", { exposure: "master" })
    const content = plan(add("A cidade", "chapter"), add("Chegada", "session", "A cidade"), ...["Mercado", "Torre", "Tumba", "Conversa", "Perdida"].map((name) => add(name, "scene", "Chegada")))
    const links: Record<string, string> = { Mercado: praca.id, Torre: escada.id, Tumba: segredo.id, Perdida: "c00000000000000000000009" }
    for (const node of content.nodes) if (links[node.title]) node.sceneId = links[node.title]
    await CampaignPlans.create({ campaignId: world.id, ...content, revision: 1, editedAt: new Date(), updatedBy: U.gm })
    play = ((await read(api("", "POST", { sessionId: P("Chegada") }), 201)) as PlayDto).play.id
})

it("o roteiro diz se a cena tem mapa, nunca teve ou perdeu", async () => {
    const links = Object.fromEntries((await load()).script.scenes.map((scene) => [scene.title, [scene.link, scene.sceneId]]))
    expect(links).toEqual({ Mercado: ["linked", praca.id], Torre: ["linked", escada.id], Tumba: ["linked", segredo.id], Conversa: ["none", null], Perdida: ["lost", null] })
})

it("alterna praça e escada em um passo, sempre com uma cena só na mesa", async () => {
    for (const [i, name] of ["Mercado", "Torre", "Mercado", "Torre"].entries()) {
        const { state } = await onTable(name)
        expect(state.current.sceneId).toBe(P(name))
        expect(await tableOf(world.id)).toMatchObject({ version: i + 1, activeScene: { sceneId: name === "Mercado" ? praca.id : escada.id } })
    }
    // Pôr em jogo outra cena do roteiro com o mapa que já está na mesa não troca nada nela.
    await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Conversa") }, { $set: { "nodes.$.sceneId": escada.id } })
    expect((await onTable("Conversa")).state.current.sceneId).toBe(P("Conversa"))
    expect(await version()).toBe(4)
    // Cada troca pelo mapa também entra na linha do tempo do ritmo.
    expect((await load()).state.pace!.track.map(({ sceneId }) => sceneId)).toEqual([null, ...["Mercado", "Torre", "Mercado", "Torre", "Conversa"].map(P)])
})

it("muda a partida e a mesa juntas, ou nenhuma das duas", async () => {
    await onTable("Mercado")
    // A mesa andou em outra janela: a partida também fica como estava.
    expect((await onTable("Torre", { tableVersion: 0 }, { status: 409 })).code).toBe("SCENE_CONFLICT")
    expect([(await load()).state.current, await activeScene()]).toEqual([{ sceneId: P("Mercado"), revision: 1 }, praca.id])
    // A partida andou em outra janela: a mesa também fica como estava.
    expect((await onTable("Torre", {}, { status: 409, rev: 0 })).code).toBe("REVISION_CONFLICT")
    expect([(await load()).state.current, await activeScene(), await version()]).toEqual([{ sceneId: P("Mercado"), revision: 1 }, praca.id, 1])
    // Uma falha no fim da transação desfaz as duas.
    const spy = vi.spyOn(SceneOperations.prototype, "save").mockRejectedValueOnce(new Error("falha simulada"))
    try {
        await onTable("Torre", {}, { status: 502 })
    } finally {
        spy.mockRestore()
    }
    expect([(await load()).state.current.sceneId, await activeScene()]).toEqual([P("Mercado"), praca.id])
})

it("um mapa “Só mestre” pede confirmação, e uma confirmação antiga não vale", async () => {
    await onTable("Mercado")
    expect((await onTable("Tumba", {}, { status: 409 })).code).toBe("MASTER_ONLY")
    const publication = publicationStamp([{ id: segredo.id, mapVersionId: segredo.mapVersionId, exposure: "master" }])
    expect((await onTable("Tumba", { confirmed: true, publication: "outra" }, { status: 409 })).code).toBe("PUBLICATION_CHANGED")
    expect([(await load()).state.current.sceneId, await activeScene()]).toEqual([P("Mercado"), praca.id])
    expect((await onTable("Tumba", { confirmed: true, publication })).state.current.sceneId).toBe(P("Tumba"))
    expect(await activeScene()).toBe(segredo.id)
    expect((await MapAssets.findById(segredo.assetId))!.exposure).toBe("master")
})

it("sem mapa ligado, recusa a troca e deixa conduzir sem ela", async () => {
    await onTable("Mercado")
    expect((await onTable("Conversa", {}, { status: 409 })).code).toBe("SCENE_UNLINKED")
    expect((await onTable("Perdida", {}, { status: 409 })).code).toBe("SCENE_LINK_LOST")
    const narrative = (await read(api(`${play}/current`, "POST", { sceneId: P("Conversa"), sceneRevision: null }, { rev: 1 }))) as PlayStateDto
    expect(narrative.state.current.sceneId).toBe(P("Conversa"))
    expect([await activeScene(), await version()]).toEqual([praca.id, 1])
    // Tirar a cena de jogo também não mexe na mesa.
    await read(api(`${play}/current`, "POST", { sceneId: null, sceneRevision: null }, { rev: 2 }))
    expect(await version()).toBe(1)
    await read(api(`${play}/current`, "POST", { sceneId: null, sceneRevision: null, activate: await shown("Mercado") }, { rev: 3 }), 400)
})

it("repetir o pedido não ativa de novo, e dois pedidos ao mesmo tempo deixam um só", async () => {
    const operation = op()
    for (let i = 0; i < 2; i++) await onTable("Mercado", { tableVersion: 0, tableSelection: 0 }, { operation, rev: 0 })
    expect(await version()).toBe(1)
    const bodies = await Promise.all(["Torre", "Mercado"].map(async (name) => ({ sceneId: P(name), sceneRevision: null, activate: await shown(name) })))
    const answers = await Promise.all(bodies.map((body) => api(`${play}/current`, "POST", body, { rev: 1 })))
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    // A cena em jogo e o mapa da mesa continuam contando a mesma história.
    const { current } = (await load()).state
    expect(await activeScene()).toBe(current.sceneId === P("Torre") ? escada.id : praca.id)
})

it("não ativa outro mapa quando o vínculo ou a cena mudaram depois que a tela foi lida", async () => {
    await onTable("Torre")
    const before = await shown("Mercado")
    const intact = async () => expect([(await load()).state.current.sceneId, await activeScene(), await version()]).toEqual([P("Torre"), escada.id, 1])
    // Outra janela ligou o Mercado à Cripta: a tela ainda anuncia a Praça.
    const link = (id: string) => CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Mercado") }, { $set: { "nodes.$.sceneId": id } })
    await link(segredo.id)
    expect((await onTable("Mercado", before, { status: 409 })).code).toBe("SCENE_LINK_CHANGED")
    await intact()
    // O vínculo é o mesmo, mas a Praça foi editada.
    await link(praca.id)
    await Scenes.updateOne({ _id: praca.id }, { $inc: { revision: 1 } })
    expect((await onTable("Mercado", before, { status: 409 })).code).toBe("SCENE_CONFLICT")
    await intact()
    expect((await onTable("Mercado")).state.current.sceneId).toBe(P("Mercado"))
    expect(await activeScene()).toBe(praca.id)
})

it("relê o vínculo se outra janela o trocar com a ativação já em andamento", async () => {
    await onTable("Torre")
    const before = await shown("Mercado")
    const findOne = SceneOperations.findOne.bind(SceneOperations) as (filter: object) => { session: (session: unknown) => Promise<unknown> }
    // A transação já leu a campanha, então a foto dela é de antes da troca, que confirma primeiro.
    const spy = vi.spyOn(SceneOperations, "findOne").mockImplementationOnce(((filter: object) => ({
        session: async (session: unknown) => {
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Mercado") }, { $set: { "nodes.$.sceneId": segredo.id }, $inc: { revision: 1 } })
            return findOne(filter).session(session)
        },
    })) as never)
    try {
        expect((await onTable("Mercado", before, { status: 409 })).code).toBe("SCENE_LINK_CHANGED")
        expect(spy.mock.calls.length).toBeGreaterThan(1)
    } finally {
        spy.mockRestore()
    }
    expect([(await load()).state.current.sceneId, await activeScene(), await version()]).toEqual([P("Torre"), escada.id, 1])
    // A disputa não conta como edição do plano: quem o tem aberto continua podendo salvar.
    const { revision } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
    await onTable("Torre")
    expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.revision).toBe(revision)
})

it("só o mestre ativa, com a partida e a campanha abertas", async () => {
    for (const as of [U.A, U.B]) expect((await api(`${play}/current`, "POST", { sceneId: P("Mercado"), sceneRevision: null, activate: await shown("Mercado") }, { rev: 0, as })).status).toBeGreaterThanOrEqual(403)
    await read(api(`${play}/end`, "POST", {}))
    expect((await onTable("Mercado", {}, { status: 409 })).code).toBe("PLAY_CLOSED")
    expect(await version()).toBe(0)
    await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
    await onTable("Mercado", {}, { status: 409 })
    expect(await version()).toBe(0)
})

it("ativar pelo Escudo registra a tentativa sem nomes nem ids", async () => {
    const info = vi.spyOn(logger, "info")
    try {
        await onTable("Mercado")
        await onTable("Tumba", {}, { status: 409 })
        // Recusado antes de chegar ao comando da cena, e uma repetição, que não conta.
        await onTable("Perdida", {}, { status: 409 })
        const operation = op()
        for (let i = 0; i < 2; i++) await onTable("Torre", { tableVersion: 1, tableSelection: 1 }, { operation, rev: 1 })
        const rows = info.mock.calls.map(([row]) => row as unknown as Record<string, unknown>).filter((row) => row.operation === "cenas/ativar")
        expect(rows.map((row) => row.result)).toEqual(["success", "conflict", "conflict", "success"])
        for (const row of rows) expect(Object.keys(row).sort()).toEqual(["environment", "module", "ms", "operation", "result", "version"])
    } finally {
        info.mockRestore()
    }
})

it("uma falha ao registrar a tentativa não impede a ativação", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation((row: unknown) => {
        if ((row as { operation?: string }).operation === "cenas/ativar") throw new Error("coleta fora do ar")
    })
    try {
        expect((await onTable("Mercado")).state.current.sceneId).toBe(P("Mercado"))
        expect((await onTable("Perdida", {}, { status: 409 })).code).toBe("SCENE_LINK_LOST")
        expect(info.mock.calls.filter(([row]) => (row as { operation?: string }).operation === "cenas/ativar")).toHaveLength(2)
    } finally {
        info.mockRestore()
    }
    expect(await activeScene()).toBe(praca.id)
})

it("a preparação da cena entra na mesa na primeira ativação", async () => {
    const id = "e00000000000000000000001"
    const token = newToken({ kind: "pseudo", name: "Guarda" }, id, 1, { x: 35, y: 35 }, 1)
    await Tokens.create({ campaignId: world.id, sceneId: praca.id, id, live: null, base: null, draft: token })
    await onTable("Mercado")
    const row = (await Tokens.findOne({ id }).lean())!
    expect(row.live).toMatchObject({ name: "Guarda" })
    expect(row).not.toHaveProperty("draft")
})
