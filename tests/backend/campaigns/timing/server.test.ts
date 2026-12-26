import { Types } from "mongoose"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { CampaignModel } from "@/features/campaigns/models"
import { copyOrigins } from "@/features/campaigns/models/adventures"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { countedOutcomes } from "@/features/campaigns/models/counted-outcomes"
import { encounters } from "@/features/campaigns/models/encounters"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { timingRevisions } from "@/features/campaigns/models/timing"
import { holdCopyWorker } from "@/features/campaigns/server/adventures/wake"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { editPlan } from "@/features/campaigns/server/plan/plan"
import { addBlock } from "@/features/campaigns/server/session-prep/edit"
import { measureRevised } from "@/features/campaigns/server/timing/outcome"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { suggestionsIn } from "@/features/campaigns/timing/compare"
import type { TimingDto } from "@/features/campaigns/timing/types"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { adventure, api as adventures, campaign, clear, copy, request } from "../adventures/fixture"
import { add, P, plan } from "../plan/build"
import { fresh, preparation, results } from "../../telemetry/signals"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { state, storage, U } from "../world/mocks"

/** Campanhas em que o mestre perdeu o vínculo ou a permissão. */
const lost = vi.hoisted(() => new Set<string>())
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async (id: string) => (lost.has(id) ? [] : Object.values((await import("../world/mocks")).U)), notifyScenes: vi.fn() }))

setupWorld()
const MIN = 60_000
const START = new Date(2026, 5, 5, 19).getTime()
const DAY = 24 * 60 * MIN
const playing = caller("plays", playsRoute as unknown as Handler)
const SCENES = ["Portão", "Altar", "Fuga"]

const block = (scene: string, content: object, order = 0) => ({ _id: P(`${scene}-${order}`), campaignId: world.id, sessionId: P("Descida"), sceneId: P(scene), order, content, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 })
beforeEach(async () => {
    holdCopyWorker(true)
    lost.clear()
    fresh()
    storage.headFile.mockReset().mockResolvedValue({})
    await Promise.all([clear(), AuditLog.deleteMany({})])
    vi.useFakeTimers({ toFake: ["Date"], now: START })
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), ...SCENES.map((name) => add(name, "scene", "Descida", { summary: `Resumo de ${name}.` }))), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    await sessionBlocks().insertMany([
        block("Portão", { ...emptyBlock("pace"), minutes: 30 }),
        block("Altar", { ...emptyBlock("pace"), minutes: 60 }),
        block("Altar", { ...emptyBlock("encounter", "Guardiões"), type: "combat", participants: [{ id: P("linha"), name: "Goblin", ref: null, count: 3, role: "" }] }, 1),
        block("Fuga", { ...emptyBlock("npc", "Duque"), objective: "SEGREDO-DO-DUQUE" }),
    ] as never)
})
afterEach(() => void vi.useRealTimers())

/** O id da cena nesta campanha. */
const idIn = async (campaignId: string, name: string) => (campaignId === world.id ? P(name) : (await copyOrigins().findOne({ campaignId, origin: P(name) }))!.itemId)
type Step = [minute: number, scene: string | null | "pausa" | "volta"]
let night = 0
/** Uma noite jogada pelas rotas do Escudo, com o relógio do teste. */
async function play(campaignId: string, steps: Step[], end: number, { marks = {}, finished = false, closing = finished, ended = true }: { marks?: Record<string, string>; finished?: boolean; closing?: boolean; ended?: boolean } = {}) {
    const from = START + ++night * DAY
    const at = (minute: number) => vi.setSystemTime(from + minute * MIN)
    const send = (path: string, body: object, rev = 0, status = 200) => read(playing(path, "POST", body, { rev, campaign: campaignId }), status)
    at(0)
    const { id } = (await send("", { sessionId: await idIn(campaignId, "Descida") }, 0, 201)).play as { id: string }
    let [scene, clock] = [0, 0]
    for (const [minute, step] of steps) {
        at(minute)
        if (step === "pausa" || step === "volta") await send(`${id}/pace/clock`, { paused: step === "pausa" }, clock++)
        else await send(`${id}/current`, { sceneId: step && (await idIn(campaignId, step)), sceneRevision: null }, scene++)
    }
    at(end)
    for (const [name, mark] of Object.entries(marks)) await plays().updateOne({ _id: id }, { $set: { [`scenes.${await idIn(campaignId, name)}`]: { mark, revision: 1 } } })
    if (ended) await send(`${id}/end`, closing ? { closing: { summary: "NOTA-DO-GRUPO", notes: [], without: [], shared: [], finished } } : {})
    return { id, from }
}
const get = (campaignId = world.id, { as, operation, path = "" }: { as?: string; operation?: string; path?: string } = {}) => adventures(`timing/${campaignId}${path}`, "GET", undefined, { as, operation })
const load = (campaignId = world.id) => read(get(campaignId)) as Promise<TimingDto>
const apply = (campaignId: string, body: object, status = 200, operation = op()) => read(adventures(`timing/${campaignId}/apply`, "POST", { without: [], dismissed: [], ...body }, { operation }), status) as Promise<{ applied: number; code: string }>
const sceneOf = (timing: TimingDto, title: string) => timing.sessions[0]!.scenes.find((scene) => scene.title === title)!
const minutes = (timing: TimingDto, title: string) => sceneOf(timing, title).samples.map((sample) => [sample.state, sample.version, sample.planned, sample.played / MIN])
const paceIn = async (campaignId: string) => Object.fromEntries((await sessionBlocks().find({ campaignId, "content.kind": "pace" }).toArray()).map((row) => [row.sceneId, [(row.content as { minutes: number }).minutes, row.revision]]))
const DONE = { Portão: "done", Altar: "done" }
const sources = (id: string) => ({ sourceId: id })

/** A aventura da biblioteca, jogada por três grupos: a campanha de origem e duas cópias da aventura. */
async function threeGroups() {
    const library = await copy(request(adventure("Cripta")))
    const [second, third] = [await copy(request(campaign("GRUPO-DE-SÁBADO"), sources(library))), await copy(request(campaign("GRUPO-DE-DOMINGO"), sources(library)))]
    await play(world.id, [[0, "Portão"], [45, "Altar"], [55, "pausa"], [75, "volta"], [115, null]], 120, { marks: DONE })
    await play(second, [[0, "Portão"], [50, "Altar"], [90, "Portão"], [95, null]], 100, { marks: { ...DONE, Fuga: "skipped" } })
    await play(third, [[0, "Portão"], [47, "Altar"], [100, "Fuga"]], 130, { finished: true })
    return { library, second, third }
}

describe("comparar as execuções", () => {
    it("junta as três pela origem das cenas, sem pausas, e sugere pela mediana", async () => {
        const { library } = await threeGroups()
        const timing = await load(library)
        expect(timing).toMatchObject({ kind: "adventure", canEdit: true, open: false, targets: [] })
        expect(timing.runs).toHaveLength(3)
        expect(timing.runs.map(({ nights, unmeasured, idle }) => [nights, unmeasured, idle / MIN])).toEqual([[1, 0, 5], [1, 0, 5], [1, 0, 0]])
        expect(minutes(timing, "Portão")).toEqual([["done", "same", 30, 45], ["done", "same", 30, 55], ["done", "same", 30, 47]])
        expect(sceneOf(timing, "Portão").samples[1]).toMatchObject({ visits: 2, first: 50 * MIN })
        expect(minutes(timing, "Altar")).toEqual([["done", "same", 60, 50], ["done", "same", 60, 40], ["done", "same", 60, 53]])
        expect(minutes(timing, "Fuga")).toEqual([["unplayed", "same", null, 0], ["skipped", "same", null, 0], ["done", "same", null, 30]])
        expect(suggestionsIn(timing.sessions).map(({ scene, minutes: next }) => [scene.title, next])).toEqual([["Portão", 45], ["Altar", 50]])
        expect(await read(get(library, { path: "/summary" }))).toEqual({ measured: 3, runs: 3, suggestions: 2 })
    })

    it("com uma execução ou com outra versão da cena, mostra os dados sem sugerir", async () => {
        const second = await copy(request(campaign("Outro grupo")))
        await play(world.id, [[0, "Portão"]], 60, { marks: { Portão: "done" } })
        expect(suggestionsIn((await load(second)).sessions)).toEqual([])
        await play(second, [[0, "Portão"]], 60, { marks: { Portão: "done" } })
        const third = await copy(request(campaign("Terceiro grupo")))
        expect(suggestionsIn((await load(third)).sessions)).toHaveLength(1)
        // A cena passou a ter uma luta que ninguém jogou: nada se compara com ela.
        const where = { campaignId: third, sceneId: await idIn(third, "Portão") }
        const fight = (await sessionBlocks().findOne({ campaignId: third, "content.kind": "encounter" }))!
        await sessionBlocks().updateOne({ _id: fight._id }, { $set: { sceneId: where.sceneId } })
        const changed = await load(third)
        expect(minutes(changed, "Portão").map(([, version]) => version)).toEqual(["changed", "changed"])
        expect(suggestionsIn(changed.sessions)).toEqual([])
    })

    it("partida aberta avisa e não conta; importada e sem linha do tempo ficam sem medição", async () => {
        const second = await copy(request(campaign("Outro grupo")))
        const { id } = await play(world.id, [[0, "Portão"]], 60, { marks: { Portão: "done" } })
        await plays().updateOne({ _id: id }, { $unset: { pace: "" }, $set: { origin: "import", when: { precision: "approximate", text: "verão com a ANA" } } })
        await play(second, [[0, "Portão"]], 60, { ended: false })
        const timing = await load(second)
        expect(timing).toMatchObject({ open: true, runs: [{ unmeasured: 1, from: { when: { precision: "approximate", text: "" } } }] })
        expect(minutes(timing, "Portão")).toEqual([["unmeasured", "same", 30, 0]])
    })

    it("a visita depois de o mestre trocar o roteiro por outro incompatível tira a cena da conta, com o motivo", async () => {
        const second = await copy(request(campaign("Outro grupo")))
        await play(second, [[0, "Portão"]], 60, { marks: { Portão: "done" } })
        await play(world.id, [[0, "Portão"]], 20)
        // Entre as noites, a cena ganhou a luta do Altar.
        await sessionBlocks().updateOne({ _id: P("Altar-1") }, { $set: { sceneId: P("Portão") } })
        await play(world.id, [[0, "Portão"]], 40, { marks: { Portão: "done" } })
        const timing = await load(second)
        expect(minutes(timing, "Portão")).toEqual([["done", "same", 30, 60], ["done", "mixed", 30, 60]])
        expect(suggestionsIn(timing.sessions)).toEqual([])
    })

    it("mostra cada noite da sessão: previsto, tempo de mesa, cenas jogadas e se terminou", async () => {
        await play(world.id, [[0, "Portão"], [40, "Altar"]], 60, { marks: { Portão: "done" }, finished: false, closing: true })
        await play(world.id, [[0, "Altar"], [50, "Fuga"]], 70, { finished: true })
        const timing = await load()
        const nights = timing.sessions[0]!.nights.map(({ planned, played, scenes, reached, missing, finished }) => [planned! / MIN, played / MIN, reached, scenes, missing, finished])
        expect(nights).toEqual([[90, 60, 2, 3, 1, false], [40, 70, 2, 2, 1, true]])
        expect(timing.sessions[0]!.nights.map((night) => night.run)).toEqual([timing.runs[0]!.key, timing.runs[0]!.key])
    })

    it("a noite em que o mestre adotou outro roteiro antes de jogar a cena se compara com o adotado", async () => {
        const from = START + ++night * DAY
        const send = (path: string, body: object, rev = 0, status = 200) => read(playing(path, "POST", body, { rev }), status)
        vi.setSystemTime(from)
        const { id } = (await send("", { sessionId: P("Descida") }, 0, 201)).play as { id: string }
        await sessionBlocks().updateOne({ _id: P("Altar-1") }, { $set: { sceneId: P("Portão") } })
        await sessionBlocks().updateOne({ campaignId: world.id, sceneId: P("Portão"), "content.kind": "pace" }, { $set: { "content.minutes": 60 } })
        vi.setSystemTime(from + 5 * MIN)
        await read(playing(`${id}/script`, "POST", {}, { rev: 1 }))
        vi.setSystemTime(from + 10 * MIN)
        await send(`${id}/current`, { sceneId: P("Portão"), sceneRevision: null })
        vi.setSystemTime(from + 70 * MIN)
        await send(`${id}/end`, {})
        const timing = await load()
        // Portão 60 e Altar 60; com o roteiro da abertura seriam 90.
        expect(timing.sessions[0]!.nights).toMatchObject([{ changed: false, planned: 120 * MIN, played: 60 * MIN, idle: 10 * MIN }])
    })

    it("ligar a partida encerrada a outra sessão, ou a nenhuma, não muda o que foi jogado nela", async () => {
        const second = await copy(request(campaign("Outro grupo")))
        const { id } = await play(world.id, [[0, "Portão"]], 50, { marks: { Portão: "done" } })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $push: { nodes: { ...plan(add("A cripta", "chapter"), add("Outra", "session", "A cripta")).nodes[1]!, order: 1 } } } as never)
        const before = await load(second)
        expect(minutes(before, "Portão")).toEqual([["done", "same", 30, 50]])
        const link = (sessionId: string | null) => read(playing(`${id}/plan`, "POST", { sessionId }, { rev: 0 }))
        for (const to of [P("Outra"), null, P("Descida"), null]) {
            vi.setSystemTime(Date.now() + DAY)
            await link(to)
            expect(await load(second)).toEqual(before)
        }
        // As que foram trocadas antes de a sessão ficar guardada: as cenas jogadas dizem qual era.
        const { versions } = (await plays().findOne({ _id: id }))!
        await plays().updateOne({ _id: id }, { $set: { versions: versions.map(({ sessionId: _sessionId, ...row }) => row) } })
        expect(await load(second)).toEqual(before)
    })

    it("mede a luta com início e fim conhecidos, e nunca a que juntou dois encontros", async () => {
        const { from } = await play(world.id, [[0, "Altar"], [20, "pausa"], [30, "volta"]], 90, { marks: { Altar: "done" } })
        const combat = op()
        const doc = { _id: P("Altar-1"), campaignId: world.id, sessionId: P("Descida"), units: [], party: [], areas: [], waves: [], alternatives: [], revision: 1, outcome: null, runs: [], updatedAt: 1, started: { combat, joined: false, at: new Date(from + 10 * MIN), npcs: [], estimate: { min: 20, max: 30 } } }
        await encounters().insertOne(doc as never)
        await CombatFacts.collection.insertOne({ campaignId: (CombatFacts.schema.path("campaignId") as { cast: (value: string) => unknown }).cast(world.id), kind: "end", encounter: combat, at: new Date(from + 60 * MIN) } as never)
        expect(sceneOf(await load(), "Altar").encounters).toMatchObject([{ title: "Guardiões", fights: [{ minutes: 40, estimate: { min: 20, max: 30 } }] }])
        await encounters().updateOne({ _id: doc._id }, { $set: { "started.joined": true } })
        expect(sceneOf(await load(), "Altar").encounters).toEqual([])
    })
})

describe("acesso", () => {
    it("só o mestre do plano abre, e nunca simulando outra pessoa", async () => {
        for (const as of [U.A, U.B]) expect((await get(world.id, { as })).status).toBeGreaterThanOrEqual(403)
        state.realUserId = U.A
        expect((await get()).status).toBe(404)
    })

    it("deixa de fora a execução que o mestre não pode mais ler, sem dizer que ela existe", async () => {
        const { library, second, third } = await threeGroups()
        expect((await load(library)).runs).toHaveLength(3)
        lost.add(third)
        const timing = await load(library)
        expect(timing.runs).toHaveLength(2)
        expect(minutes(timing, "Altar")).toHaveLength(2)
        lost.add(second)
        expect(await read(get(library, { path: "/summary" }))).toEqual({ measured: 1, runs: 1, suggestions: 0 })
    })

    it("a campanha que passou a ser de outro mestre não abre nem entra na conta", async () => {
        const { library, second } = await threeGroups()
        // Pela coleção: o modelo não deixa o dono mudar.
        const { modifiedCount } = await CampaignModel.collection.updateOne({ _id: new Types.ObjectId(second) }, { $set: { ownerId: U.A } })
        expect(modifiedCount).toBe(1)
        expect(await read(get(second), 403)).toMatchObject({ code: "OWNER_ONLY" })
        const timing = await load(library)
        expect(timing.runs).toHaveLength(2)
        expect(minutes(timing, "Portão").map(([, , , played]) => played)).toEqual([45, 47])
    })

    it("nada do outro grupo sai na resposta: nomes, notas, resumos e ids", async () => {
        const { library, second, third } = await threeGroups()
        const text = JSON.stringify(await load(library))
        const ids = (await plays().find({}).toArray()).map((row) => row._id)
        for (const secret of ["GRUPO-DE", "NOTA-DO-GRUPO", "SEGREDO-DO-DUQUE", "Ravenloft", world.id, second, third, ...ids, await idIn(second, "Portão"), U.gm]) expect(text).not.toContain(secret)
    })
})

describe("aplicar", () => {
    const wanted = async (campaignId: string) => {
        const { sessions } = await load(campaignId)
        return suggestionsIn(sessions).map(({ scene, minutes: next }) => ({ id: scene.id, minutes: next, suggested: next, revision: scene.revision }))
    }

    it("muda só a duração das cenas escolhidas neste plano, com cópia do roteiro, e repetir não aplica de novo", async () => {
        const { library, third } = await threeGroups()
        const [portão, altar] = [await idIn(library, "Portão"), await idIn(library, "Altar")]
        const before = { origin: await paceIn(world.id), third: await paceIn(third), plays: await plays().find({}).toArray(), used: await sessionVersions().find({ campaignId: { $ne: library } }).toArray() }
        const [first, second] = await wanted(library)
        const [operation, body] = [op(), { scenes: [first, { ...second, minutes: 55 }], dismissed: [] }]
        expect(await apply(library, body, 200, operation)).toEqual({ applied: 2 })
        expect(await paceIn(library)).toEqual({ [portão]: [45, 2], [altar]: [55, 2] })
        expect(await apply(library, body, 200, operation)).toEqual({ applied: 2 })
        expect(await paceIn(library)).toEqual({ [portão]: [45, 2], [altar]: [55, 2] })
        expect(await timingRevisions().countDocuments()).toBe(1)
        const [kept] = await sessionVersions().find({ campaignId: library }).toArray()
        expect(kept!.blocks.flatMap((row) => (row.content.kind === "pace" ? [row.content.minutes] : [])).sort()).toEqual([30, 60])
        expect({ origin: await paceIn(world.id), third: await paceIn(third), plays: await plays().find({}).toArray(), used: await sessionVersions().find({ campaignId: { $ne: library } }).toArray() }).toEqual(before)
        expect(preparation("suggestions_total", "timing")).toEqual({ accepted: 1, adjusted: 1 })
    })

    it("cria a duração que faltava e conta o que foi desmarcado", async () => {
        const library = await copy(request(adventure("Cripta")))
        const second = await copy(request(campaign("Outro grupo"), sources(library)))
        for (const id of [world.id, second]) await play(id, [[0, "Portão"], [45, "Altar"], [95, "Fuga"]], 125, { finished: true })
        const [portão, altar, fuga] = await wanted(library)
        expect(fuga).toMatchObject({ id: await idIn(library, "Fuga"), minutes: 30, revision: null })
        await apply(library, { scenes: [{ ...fuga!, minutes: 35 }], dismissed: [portão!.id, altar!.id] })
        expect((await paceIn(library))[fuga!.id]).toEqual([35, 1])
        expect(preparation("suggestions_total", "timing")).toEqual({ adjusted: 1, discarded: 2 })
    })

    it("o mesmo pedido reenviado enquanto o primeiro ainda grava responde o mesmo, e aplica uma vez", async () => {
        const { library } = await threeGroups()
        const [first] = await wanted(library)
        const operation = op()
        // O reenvio procura o pedido antes de ele existir, e o primeiro termina antes de o reenvio ler a comparação.
        const looking = vi.spyOn(timingRevisions(), "findOne").mockImplementationOnce(async () => {
            expect(await apply(library, { scenes: [first] }, 200, operation)).toEqual({ applied: 1 })
            return null
        })
        try {
            expect(await apply(library, { scenes: [first] }, 200, operation)).toEqual({ applied: 1 })
        } finally {
            looking.mockRestore()
        }
        expect(await timingRevisions().countDocuments()).toBe(1)
        expect((await paceIn(library))[first!.id]).toEqual([45, 2])
    })

    it("se o roteiro muda entre a conferência e a escrita, a sugestão é conferida de novo e nada é gravado", async () => {
        const { library } = await threeGroups()
        const [portão] = await wanted(library)
        const before = await paceIn(library)
        const [session, content] = [await idIn(library, "Descida"), { ...emptyBlock("encounter", "Reforços"), type: "combat" as const, participants: [{ id: crypto.randomUUID(), name: "Orc", ref: null, count: 2, role: "" }] }]
        // `openScript` procura o preparo depois de a sugestão ser conferida e antes de qualquer escrita: aí a outra aba grava a luta nova.
        const preps = sessionPreps()
        const find = preps.findOne.bind(preps)
        let kept = 0
        const looking = vi.spyOn(preps, "findOne").mockImplementationOnce((async (...args: Parameters<typeof find>) => {
            await addBlock({ campaignId: library, userId: U.gm, status: "active", kind: "adventure" }, session, { id: crypto.randomUUID(), sceneId: portão!.id, index: null, content } as never)
            kept = await sessionVersions().countDocuments({ campaignId: library })
            return find(...args)
        }) as never)
        try {
            expect((await apply(library, { scenes: [portão] }, 409)).code).toBe("TIMING_CONFLICT")
        } finally {
            looking.mockRestore()
        }
        expect(await sessionBlocks().countDocuments({ campaignId: library, sceneId: portão!.id, "content.kind": "encounter" })).toBe(1)
        expect(await paceIn(library)).toEqual(before)
        // Só a cópia que a edição da outra aba guardou.
        expect(await sessionVersions().countDocuments({ campaignId: library })).toBe(kept)
        expect(await timingRevisions().countDocuments()).toBe(0)
        expect(preparation("suggestions_total", "timing")).toEqual({})
    })

    it("a cena removida pela Linha do Tempo durante a aplicação, num roteiro já editado, não recebe duração", async () => {
        const { library } = await threeGroups()
        const [portão] = await wanted(library)
        const session = await idIn(library, "Descida")
        // Já editado, o roteiro não grava o plano por conta própria.
        await addBlock({ campaignId: library, userId: U.gm, status: "active", kind: "adventure" }, session, { id: crypto.randomUUID(), sceneId: null, index: null, content: { ...emptyBlock("notes"), text: "Lembrete" } } as never)
        expect((await sessionPreps().findOne({ _id: session }))!.editedAt).toBeTruthy()
        const before = await paceIn(library)
        const kept = await sessionVersions().countDocuments({ campaignId: library })
        const preps = sessionPreps()
        const find = preps.findOne.bind(preps)
        const looking = vi.spyOn(preps, "findOne").mockImplementationOnce((async (...args: Parameters<typeof find>) => {
            vi.setSystemTime(Date.now() + MIN)
            await editPlan(library, U.gm, (await CampaignPlans.findOne({ campaignId: library }).lean())!.revision, op(), [{ type: "remove", id: portão!.id }])
            return find(...args)
        }) as never)
        try {
            await apply(library, { scenes: [portão] }, 404)
        } finally {
            looking.mockRestore()
        }
        expect((await CampaignPlans.findOne({ campaignId: library }).lean())!.nodes.map((node) => node.id)).not.toContain(portão!.id)
        expect(await paceIn(library)).toEqual(before)
        expect(await sessionVersions().countDocuments({ campaignId: library })).toBe(kept)
        expect(await timingRevisions().countDocuments()).toBe(0)
        expect(preparation("suggestions_total", "timing")).toEqual({})
    })

    it("a sugestão que perdeu a base não é gravada: acesso retirado, execução desmarcada, outra versão da cena ou outra conta", async () => {
        const { library, second, third } = await threeGroups()
        const [portão, altar] = await wanted(library)
        const before = await paceIn(library)
        const refused = async (body: object) => {
            expect((await apply(library, body, 409)).code).toBe("TIMING_CONFLICT")
            expect(await paceIn(library)).toEqual(before)
            expect(await timingRevisions().countDocuments()).toBe(0)
            expect(await sessionVersions().countDocuments({ campaignId: library })).toBe(0)
        }
        const runs = (await load(library)).runs.map((run) => run.key)
        await refused({ scenes: [portão], without: runs.slice(0, 2) })
        // Com as duas que restam, a conta dá outro valor; com uma só, não há sugestão.
        lost.add(third)
        expect((await wanted(library)).map((row) => row.suggested)).toEqual([50, 45])
        await refused({ scenes: [altar] })
        await refused({ scenes: [portão, altar] })
        lost.add(second)
        expect(await wanted(library)).toEqual([])
        await refused({ scenes: [portão] })
        lost.clear()
        const encounter = (await sessionBlocks().findOne({ campaignId: library, "content.kind": "encounter" }))!
        await sessionBlocks().updateOne({ _id: encounter._id }, { $set: { sceneId: portão!.id } })
        await refused({ scenes: [portão] })
        expect(preparation("suggestions_total", "timing")).toEqual({})
        await sessionBlocks().updateOne({ _id: encounter._id }, { $set: { sceneId: altar!.id } })
        expect(await apply(library, { scenes: [portão] })).toEqual({ applied: 1 })
    })

    it("um conflito em uma cena não grava nenhuma", async () => {
        const { library } = await threeGroups()
        const scenes = await wanted(library)
        const before = await paceIn(library)
        expect((await apply(library, { scenes: [scenes[0], { ...scenes[1], revision: 9 }] }, 409)).code).toBeTruthy()
        expect(await paceIn(library)).toEqual(before)
        expect(await sessionVersions().countDocuments({ campaignId: library })).toBe(0)
        expect(await timingRevisions().countDocuments()).toBe(0)
        expect(preparation("suggestions_total", "timing")).toEqual({})
    })

    it("a cena já jogada, a de outra campanha e o destino arquivado são recusados", async () => {
        const { library, third } = await threeGroups()
        const played = sceneOf(await load(third), "Portão")
        expect(played.played).toBe(true)
        expect((await apply(third, { scenes: [{ id: played.id, minutes: 45, suggested: 45, revision: played.revision }] }, 409)).code).toBe("PLAN_LIVED")
        const [first] = await wanted(library)
        await apply(third, { scenes: [first] }, 404)
        await CampaignModel.updateOne({ _id: library }, { $set: { status: "archived" } })
        const { status } = await adventures(`timing/${library}/apply`, "POST", { without: [], dismissed: [], scenes: [first] })
        expect([403, 409]).toContain(status)
        expect((await adventures(`timing/${library}/apply`, "POST", { without: [], dismissed: [], scenes: [first] }, { as: U.A })).status).toBeGreaterThanOrEqual(403)
    })

    it("sem nada por jogar aqui, indica as aventuras e campanhas em que ainda dá", async () => {
        const { library, third } = await threeGroups()
        const timing = await load(third)
        expect(timing.sessions[0]!.scenes.every((scene) => scene.played)).toBe(true)
        // Nas outras campanhas, o diário não diz que as cenas aconteceram.
        expect(timing.targets[0]).toEqual({ id: library, name: "Cripta", kind: "adventure", scenes: 3 })
    })
})

describe("telemetria", () => {
    it("conta uma vez por abertura, e o resumo não conta", async () => {
        const { library } = await threeGroups()
        fresh()
        const operation = op()
        await read(get(library, { operation }))
        await read(get(library, { operation }))
        await read(get(library, { path: "/summary" }))
        expect(results("adventure.timing")).toEqual({ ok: 1 })
        expect(preparation("items_total", "timing")).toEqual({ measured: 7 })
        await get(world.id, { as: U.A, operation: op() })
        expect(results("adventure.timing")).toEqual({ ok: 1, refused: 1 })
    })

    it("se o banco não confirma que é a primeira vez, a abertura não conta, nem no reenvio", async () => {
        const { library } = await threeGroups()
        fresh()
        const operation = op()
        const saving = vi.spyOn(countedOutcomes(), "updateOne").mockRejectedValue(new Error("tempo esgotado"))
        try {
            for (let again = 0; again < 2; again++) expect(((await read(get(library, { operation }))) as TimingDto).runs).toHaveLength(3)
            expect(saving).toHaveBeenCalledTimes(2)
        } finally {
            saving.mockRestore()
        }
        expect(results("adventure.timing")).toEqual({})
        expect(preparation("items_total", "timing")).toEqual({})
        await read(get(library, { operation }))
        expect(results("adventure.timing")).toEqual({ ok: 1 })
    })

    it("diz uma vez se a estimativa revista acertou mais do que a antiga", async () => {
        const { library } = await threeGroups()
        const portão = await idIn(library, "Portão")
        await apply(library, { scenes: [{ id: portão, minutes: 45, suggested: 45, revision: 1 }] })
        const next = await copy(request(campaign("Quarto grupo"), sources(library)))
        await play(next, [[0, "Portão"]], 50, { marks: { Portão: "done" } })
        await vi.waitFor(() => expect(preparation("timing_outcomes_total")).toEqual({ closer: 1 }))
        await measureRevised(next)
        expect(preparation("timing_outcomes_total")).toEqual({ closer: 1 })
    })

    it("desligada, compara e aplica do mesmo jeito", async () => {
        const { library } = await threeGroups()
        telemetry.configure({ enabled: false, sampleRate: 1 })
        const timing = await load(library)
        const { scene, minutes: next } = suggestionsIn(timing.sessions)[0]!
        expect(await apply(library, { scenes: [{ id: scene.id, minutes: next, suggested: next, revision: scene.revision }] })).toEqual({ applied: 1 })
        expect(await paceIn(library)).toMatchObject({ [scene.id]: [45, 2] })
    })
})
