import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { CampaignModel } from "@/features/campaigns/models"
import { assemblies } from "@/features/campaigns/models/atlas-assembly"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc } from "@/features/campaigns/models/plan"
import { Characters } from "@/features/campaigns/models/preparation"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { mergeCommands } from "@/features/campaigns/chapters/sessions"
import { materials, parts, versions } from "@/features/campaigns/models/materials"
import { Assets } from "@/features/campaigns/models/media"
import { applyPlan } from "@/features/campaigns/plan/commands"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { planTree } from "@/features/campaigns/plan/tree"
import { contentOf } from "@/features/campaigns/server/plan/plan"
import { planRoute } from "@/features/campaigns/server/plan/route"
import { recoverPreps } from "@/features/campaigns/server/session-prep/recovery"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import type { PrepBlockDto, PrepEstimateDto, PrepVersionDetailDto, PrepVersionDto, SessionPrepDto, SessionPrepsDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContentOf } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { MonsterModel } from "@/features/monsters/models/monster"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { add, P, plan, remove, update } from "../plan/build"
import { addMaterial, addVersion, BOOK } from "../structure/mocks"
import { addEntry, caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"
import { agent, ai, block, calls, code, part, promptsOf, resetPreps, sessionOf, story } from "./mocks"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
const access = vi.hoisted(() => ({ lost: false }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => (access.lost ? [] : Object.values(U)) }))

setupWorld()
beforeEach(async () => {
    resetPreps()
    access.lost = false
    holdPrepWorker(true)
    await Promise.all([sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), structureStages().deleteMany({}), AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), Characters.deleteMany({}), Assets.deleteMany({}), MonsterModel.collection.deleteMany({})])
})

const api = caller("session-prep", sessionPrepRoute as unknown as Handler)
const planApi = caller("plan", planRoute as unknown as Handler)
const [ONE, TWO, THREE] = ["Noite 1", "Noite 2", "Noite 3"].map(P) as [string, string, string]
const load = (id = ONE) => read(api(id)) as Promise<SessionPrepDto>
const list = () => read(api("")) as Promise<SessionPrepsDto>
const body = (ids: string[], over: Record<string, unknown> = {}, revisions: Record<string, number> = {}) => ({ sessions: ids.map((id) => ({ id, revision: revisions[id] ?? 0, scopes: null })), minutes: 120, pace: "normal", freedom: "balanced", guidance: "", houseRules: "", ...over })
const start = async (ids: string[], over: Record<string, unknown> = {}, status = 202) => {
    const { sessions } = await list()
    return read(api("start", "POST", body(ids, over, Object.fromEntries(sessions.map((row) => [row.id, row.run?.revision ?? 0])))), status)
}
const sweep = async () => {
    await sessionPreps().updateMany({}, { $set: { next: 0 } })
    await sweepPreps({ schedule: false })
}
const work = async () => {
    for (let i = 0; i < 12 && (await sessionPreps().countDocuments({ state: "running" })); i++) await sweep()
}
const run = async (ids = [ONE], over: Record<string, unknown> = {}) => {
    await start(ids, over)
    await work()
    return load(ids[0])
}
const post = async (path: string, data: unknown = {}, status = 200, id = ONE) => read(api(`${id}/${path}`, "POST", data, { rev: (await load(id)).run?.revision ?? 1 }), status) as Promise<SessionPrepDto & { code: string; error: string }>
const onBlock = (row: PrepBlockDto, command: unknown, status = 200, id = ONE) => read(api(`${id}/blocks/${row.id}`, "POST", command, { rev: row.revision }), status) as Promise<SessionPrepDto & { code: string }>
const onScene = async (command: unknown, status = 200, id = ONE) => read(api(`${id}/scenes`, "POST", command, { rev: (await load(id)).planRevision }), status) as Promise<SessionPrepDto & { code: string }>
const content = async () => contentOf(await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>())
const mutate = async (...commands: PlanCommand[]) => CampaignPlans.updateOne({ campaignId: world.id }, { $set: { ...applyPlan(await content(), commands) }, $inc: { revision: 1 } })
const edit = async (...commands: PlanCommand[]) => {
    const { revision } = (await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>())!
    return read(planApi("commands", "POST", { commands }, { rev: revision, operation: op() }))
}
const seed = (...commands: PlanCommand[]) =>
    CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), ...["Noite 1", "Noite 2", "Noite 3"].map((name) => add(name, "session", "A cripta", { summary: `Resumo da ${name}.` })), ...commands), revision: 1, editedAt: new Date(), updatedBy: U.gm })
const sceneIn = (dto: SessionPrepDto, name: string) => dto.scenes.find((row) => row.title.endsWith(name))!
type Row<K extends PrepBlockDto["content"]["kind"]> = PrepBlockDto & { content: PrepContentOf<K> }
const blockIn = <K extends PrepBlockDto["content"]["kind"]>(dto: SessionPrepDto, kind: K, scene?: string) => dto.blocks.find((row) => row.content.kind === kind && (scene === undefined || row.sceneId === sceneIn(dto, scene).id)) as Row<K>
const picture = async (campaignId = world.id) => String((await Assets.create({ campaignId, memberId: "m", createdBy: U.gm, name: "Mapa", mime: "image/png", size: 1, key: op(), origin: "upload", status: "ready" }))._id)
const goblin = async () => String((await MonsterModel.collection.insertOne({ name: "Goblin", originalName: "Goblin", status: "active" } as never)).insertedId)

describe("acesso", () => {
    it("é só do mestre, mesmo para quem tem `*`, e campanha arquivada só consulta", async () => {
        await seed()
        const id = randomUUID()
        const attempts: [string, string, unknown?][] = [["", "GET"], [ONE, "GET"], [`${ONE}/versions`, "GET"], [`${ONE}/versions/1`, "GET"], ["estimate", "POST", body([ONE])], ["start", "POST", body([ONE])], ["house-rules", "POST", { houseRules: "" }], [`${ONE}/retry`, "POST", {}], [`${ONE}/cancel`, "POST", {}], [`${ONE}/rewrite`, "POST", { mode: "redo", target: { type: "scene", id }, guidance: "" }], [`${ONE}/blocks`, "POST", { id, sceneId: null, index: null, content: emptyBlock("hook") }], [`${ONE}/blocks/${id}`, "POST", { type: "remove" }], [`${ONE}/scenes`, "POST", { type: "remove", id }], [`${ONE}/scenes/${id}/resource`, "POST", { kind: "image", id: null }], [`${ONE}/records`, "POST", { items: [{ blockId: id, rowId: null }] }], [`${ONE}/versions`, "POST", { name: "x" }], [`${ONE}/versions/1/restore`, "POST", { blockId: null }]]
        for (const [path, method, data] of attempts) {
            await read(api(path, method, data, { as: U.A }), 403)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, data, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, data), 404)
            state.realUserId = undefined
        }
        await read(api("nada", "POST", {}), 404)
        await read(api(`${ONE}/nada`, "POST", {}), 404)
        // A sessão de uma campanha não abre pela outra.
        await read(api(ONE, "GET", undefined, { campaign: world.other }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await list()).toMatchObject({ canEdit: false, sessions: [{ title: "Noite 1" }, {}, {}] })
        expect((await start([ONE], {}, 409)).code).toBe("ARCHIVED")
    })

    it("recusa lote grande, sessão repetida, inexistente ou já vivida e IA desligada", async () => {
        const lived = await addEntry({ kind: "event", title: "Chegamos", happened: true })
        await seed(update("Noite 1", { entryId: lived.id }))
        await start(Array.from({ length: 11 }, (_, i) => P(`x${i}`)), {}, 400)
        await start([TWO, TWO], {}, 400)
        await start([P("nada")], {}, 404)
        await start([P("A cripta")], {}, 404)
        expect((await start([TWO, ONE], {}, 409)).code).toBe("PLAN_LIVED")
        expect((await load()).session).toMatchObject({ lived: true, happened: true })
        await JournalEntries.updateOne({ _id: lived.id }, { $set: { happened: false } })
        expect((await load()).session).toMatchObject({ lived: false, happened: false })
        await JournalEntries.updateOne({ _id: lived.id }, { $set: { happened: true } })
        agent.available = false
        expect((await start([TWO], {}, 409)).code).toBe("AI_UNAVAILABLE")
        expect(await sessionPreps().countDocuments({})).toBe(0)
        expect(ai.generate).not.toHaveBeenCalled()
    })
})

describe("da sessão ao roteiro", () => {
    it("escreve começo, cenas e fim, com as cenas no plano e nada novo no diário", async () => {
        const mira = await addEntry({ title: "Mira", body: "Guia da região." })
        const monster = await goblin()
        await seed(update("Noite 1", { summary: "Mira leva o grupo à cripta." }))
        const dto = await run()
        expect(calls()).toEqual(["outline", "scene", "scene", "scene", "frame"])
        expect(ai.generate.mock.calls[0]![0]).toMatchObject({ endUser: U.gm, consumption: { origin: "campaign-sessions", subject: world.id } })
        expect(dto.run).toMatchObject({ state: "ready", failure: null, manual: false })
        // Sem etapa de aprovação: o roteiro pronto já pede a montagem do atlas (DND-155).
        expect(await assemblies().findOne({ _id: world.id })).toMatchObject({ state: "running", trigger: "session" })
        expect(dto.scenes.map((scene) => scene.title)).toEqual(["Noite 1: chegada", "Noite 1: encontro", "Noite 1: desvio"])
        const tree = planTree(await content())
        expect(tree.childrenOf(ONE).map((node) => [node.kind, node.status])).toEqual([["scene", "prepared"], ["scene", "prepared"], ["scene", "prepared"]])
        expect(tree.byId.get(ONE)!.status).toBe("prepared")
        expect(tree.childrenOf(THREE)).toEqual([])

        // Quem somou os minutos foi o servidor.
        expect(dto.timing).toEqual({ required: 100, optional: 30, target: 120, missing: 0, fit: "ok" })
        expect(blockIn(dto, "pace", "desvio").content).toMatchObject({ type: "social", required: false, minutes: 30 })
        // Indivíduo da campanha, definição do catálogo e quantidade são coisas diferentes.
        expect(blockIn(dto, "npc", "chegada").content).toMatchObject({ title: "Mira", ref: { type: "entry", id: mira.id }, hides: "Ela abriu a cripta. (1)" })
        expect(blockIn(dto, "encounter", "encontro").content).toMatchObject({ title: "Emboscada", type: "combat", participants: [{ name: "Goblin", count: 3, ref: { type: "catalog", kind: "monster", id: monster } }], checks: [{ text: "Percepção CD 13. (1)" }] })
        expect(dto.catalog[`monster:${monster}`]).toBe("Goblin")
        const clue = blockIn(dto, "clue", "chegada")
        expect(clue).toMatchObject({ alerts: [], content: { important: true, ways: [{ source: null }, { source: { type: "entry", id: mira.id } }] } })
        expect(clue.content.ways.every((way) => way.sceneId === sceneIn(dto, "chegada").id)).toBe(true)
        expect(["resume", "opening", "ending", "hook"].map((kind) => blockIn(dto, kind as "hook")?.sceneId)).toEqual([null, null, null, null])
        expect(dto.blocks.every((row) => !row.edited && row.trace.every((trace) => trace.origin === "ai"))).toBe(true)

        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
        const resources = Object.fromEntries(sceneIn(dto, "encontro").resources.map((row) => [row.label, row.state]))
        expect(resources).toEqual({ "Cena da mesa": "pending", Imagem: "pending", Goblin: "available", "Adaga de prata": "pending" })
        const events = publish.mock.calls.filter(([, event]) => event === "campaigns.session-prep.changed")
        expect(events.length).toBeGreaterThan(1)
        for (const [channels, , payload] of events) {
            expect(channels).toEqual([expect.stringContaining(U.gm)])
            expect(payload).toEqual({ campaignId: world.id })
        }
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Mira|carta|cripta/i)
        expect(JSON.stringify(dto)).not.toContain("claim")
    })

    it("a recapitulação só recebe o que aconteceu e o grupo todo lê", async () => {
        const entry = async (title: string, visibility: object, happened = true) => (await addEntry({ kind: "event", title, body: `Texto de ${title}.`, visibility, happened })).id
        const ids = [await entry("A ponte caiu", { mode: "party", memberIds: [] }), await entry("O sonho de Ana", { mode: "members", memberIds: [world.a] })]
        await entry("Rascunho escondido", { mode: "master", memberIds: [] }, false)
        await entry("A traição do barão", { mode: "master", memberIds: [] })
        await seed(add("Antes", "chapter"), add("Ponte", "scene", "Antes", { entryId: ids[0]! }), add("Sonho", "scene", "Antes", { entryId: ids[1]! }))
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { arcs: [{ id: P("culto"), title: "O culto da lua", color: "#aa3355", summary: "", motivation: "Despertar a deusa." }] } })
        const dto = await run()
        const [recap] = promptsOf("recap")
        expect(recap).toContain("A ponte caiu")
        expect(recap).not.toMatch(/sonho|Rascunho|traição|Mira|duque|culto|deusa/i)
        const [scene] = promptsOf("scene")
        expect(block(scene!, "so_o_mestre_sabe")).toContain("O sonho de Ana")
        expect(block(scene!, "so_o_mestre_sabe")).toContain("A traição do barão")
        expect(block(scene!, "aconteceu")).not.toMatch(/sonho|traição|culto/)
        expect(block(scene!, "arcos_e_tempo")).toContain("Despertar a deusa.")
        expect(blockIn(dto, "recap")).toMatchObject({ sceneId: null, content: { text: "O grupo se lembra. (1)" } })
    })

    it("a recapitulação sem apoio num acontecimento que o grupo conhece não entra", async () => {
        const told = await addEntry({ kind: "event", title: "A ponte caiu", body: "Caiu.", happened: true, visibility: { mode: "party", memberIds: [] } })
        await seed(add("Antes", "chapter"), add("Ponte", "scene", "Antes", { entryId: told.id }))
        ai.answers.recap = () => ({ recap: [{ text: "Inventado.", cites: [], invented: true }] })
        expect(blockIn(await run(), "recap")).toBeUndefined()
    })

    it("dá uma oportunidade ao personagem, com a história da ficha marcada como privada", async () => {
        await Characters.collection.insertOne({ campaignId: world.id, active: true, sheet: { name: "Ana", class: "Maga", level: 4, history: "Perdeu a irmã na guerra." } } as never)
        await seed()
        const dto = await run()
        expect(block(promptsOf("frame")[0]!, "personagens_dos_jogadores")).toContain("Perdeu a irmã na guerra.")
        for (const stage of ["outline", "scene"] as const) expect(promptsOf(stage).join()).not.toContain("Perdeu a irmã")
        expect(blockIn(dto, "spotlight", "chegada").content).toMatchObject({ title: "Ana" })
    })

    it("pista importante com um caminho só pede outros; se não vierem, avisa", async () => {
        const base = story.scene!
        ai.answers.scene = (prompt, instructions) => {
            const answer = base(prompt, instructions) as { clues: { ways: unknown[] }[] }
            answer.clues[0]?.ways.pop()
            return answer
        }
        ai.answers.ways = (prompt) => ({ clues: [{ code: block(prompt, "pedidos").split(" | ")[0], ways: [{ text: "O diário do coveiro.", cites: [], invented: true, via: null, scene: "S2" }] }] })
        await seed()
        const helped = await run()
        expect(calls().filter((stage) => stage === "ways")).toHaveLength(1)
        expect(blockIn(helped, "clue")).toMatchObject({ alerts: [], content: { ways: [{}, { sceneId: sceneIn(helped, "encontro").id }] } })

        ai.take = 2
        ai.answers.ways = () => ({ clues: [] })
        expect(blockIn(await run(), "clue").alerts).toEqual(["single"])
    })

    it("lê o trecho escolhido, guarda a origem e, no modo Fiel, deixa de fora o que não tem fonte", async () => {
        const book = await addMaterial(world.id, "Livro", "A cripta tem uma porta selada.")
        const other = await addMaterial(world.other, "De outra campanha", "Nada.")
        await seed()
        const scoped = (materialId: string, freedom = "balanced") => ({ ...body([ONE], { freedom }), sessions: [{ id: ONE, revision: 0, scopes: [{ materialId, from: 1, to: 1 }] }] })
        await read(api("start", "POST", scoped(other)), 400)
        const estimate = (await read(api("estimate", "POST", scoped(book)))) as PrepEstimateDto
        expect(estimate.sessions[0]).toMatchObject({ id: ONE, scopes: [{ title: "Livro" }] })
        ai.answers.outline = (prompt) => {
            const cite = block(prompt, "fatos").split("\n").find((row) => row.includes("porta selada"))!.split(" | ")[0]!
            return { scenes: [{ is: null, title: "A porta", type: "exploration", required: true, minutes: 60, summary: [{ text: "Uma porta selada.", cites: [cite], invented: false }], involved: [], covers: [] }], clues: [] }
        }
        ai.answers.scene = (prompt) => {
            const cite = block(prompt, "fatos").split("\n").find((row) => row.includes("porta selada"))!.split(" | ")[0]!
            return { aloud: [{ text: "Há uma porta selada.", cites: [cite], invented: false }], development: [{ text: "Um dragão aparece.", cites: [], invented: true }], encounters: [{ name: "Dragão", type: "combat", participants: [{ who: "Dragão", count: 1, role: "" }] }] }
        }
        await read(api("start", "POST", scoped(book, "faithful")), 202)
        await work()
        const dto = await load()
        expect(calls()).toContain("check")
        expect(dto.config.scopes).toEqual([{ materialId: book, version: 1, from: 1, to: 1, title: "Livro" }])
        expect(blockIn(dto, "aloud")).toMatchObject({ content: { text: "Há uma porta selada." }, trace: [{ field: "text", origin: "material", sources: [{ materialId: book, part: 1 }] }] })
        expect(dto.sources.titles[book]).toBe("Livro")
        expect(blockIn(dto, "development")).toBeUndefined()
        expect(blockIn(dto, "encounter")).toBeUndefined()
        expect(blockIn(dto, "opening")).toBeUndefined()
    })

    it("as regras da casa são uma só para toda a campanha", async () => {
        await seed()
        expect((await read(api("house-rules", "POST", { houseRules: "Crítico dobra tudo." })) as SessionPrepsDto).houseRules).toBe("Crítico dobra tudo.")
        await run([ONE], { houseRules: "Sem ressurreição." })
        expect((await list()).houseRules).toBe("Sem ressurreição.")
        expect(block(promptsOf("scene")[0]!, "regras_da_casa")).toContain("Sem ressurreição.")
    })
})

describe("lote", () => {
    it("a sessão seguinte espera a anterior e parte do que saiu dela; a terceira fica idêntica", async () => {
        await seed(add("Cena minha", "scene", "Noite 3", { summary: "Do mestre." }))
        const before = await load(THREE)
        await start([TWO, ONE])
        expect((await list()).sessions.map((row) => row.run?.waiting ?? null)).toEqual([[], [ONE], null])
        const order: string[] = []
        ai.before = (stage, prompt) => void (stage === "outline" && order.push(sessionOf(prompt)))
        await work()
        expect(order).toEqual(["Noite 1", "Noite 2"])
        expect(block(promptsOf("outline")[1]!, "sessoes_anteriores")).toContain("Emboscada")
        expect((await list()).sessions.map((row) => [row.run?.state, row.scenes])).toEqual([["ready", 3], ["ready", 3], [undefined, 1]])
        const after = await load(THREE)
        expect([after.run, after.scenes, after.blocks]).toEqual([before.run, before.scenes, before.blocks])
        expect(new Set((await list()).sessions.slice(0, 2).map((row) => row.run!.cost.calls)).size).toBe(1)
    })

    it("a que falha não segura as outras, que ficam avisadas; continuar não paga de novo", async () => {
        await seed()
        ai.before = (stage, prompt) => {
            if (stage === "scene" && prompt.includes("Noite 1: encontro |") && block(prompt, "cena_pedida").includes("encontro") && sessionOf(prompt) === "Noite 1") throw new Error("fora do ar")
        }
        await start([ONE, TWO])
        await work()
        const [one, two] = (await list()).sessions
        expect(one!.run).toMatchObject({ state: "failed", failure: expect.any(String) })
        expect(one!.scenes).toBe(0)
        expect(two!.run).toMatchObject({ state: "ready", alone: [ONE] })

        ai.before = null
        ai.generate.mockClear()
        await post("retry")
        await work()
        expect(calls()).toEqual(["scene", "scene", "frame"])
        expect((await load()).scenes).toHaveLength(3)
    })

    it("parar libera quem esperava e o que já foi escrito não entra", async () => {
        await seed()
        await start([ONE, TWO])
        await post("cancel")
        await work()
        expect((await list()).sessions.map((row) => row.run?.state)).toEqual(["canceled", "ready", undefined])
        expect((await load()).scenes).toEqual([])
    })
})

describe("lote com sessões no meio", () => {
    it("a terceira parte do roteiro da primeira, sem confundi-la com a segunda, que fica intacta", async () => {
        await seed()
        const before = await load(TWO)
        await run([ONE, THREE])
        const known = block(promptsOf("outline")[1]!, "sessoes_anteriores")
        expect(known).toContain("Alguém os segue")
        expect(known.indexOf("Preparada agora")).toBeLessThan(known.indexOf("Sessão anterior: "))
        expect(known.slice(known.indexOf("Sessão anterior: "))).toContain("Noite 2")
        const after = await load(TWO)
        expect([after.run, after.scenes, after.blocks]).toEqual([before.run, before.scenes, before.blocks])
    })

    it("o roteiro inteiro da anterior chega à seguinte, com o desfecho no fim", async () => {
        await seed(add("Portão", "scene", "Noite 1"))
        for (let i = 0; i < 24; i++) await read(api(`${ONE}/blocks`, "POST", { id: randomUUID(), sceneId: P("Portão"), index: null, content: { ...emptyBlock("notes"), text: `Nota ${i}. ${"Um detalhe longo da cena. ".repeat(12)}` } }))
        await run([ONE, THREE])
        const known = block(promptsOf("outline")[1]!, "sessoes_anteriores")
        const lead = known.slice(0, known.indexOf("Sessão anterior: "))
        expect(lead).toContain("Nota 0.")
        expect(lead).toContain("Nota 23.")
        expect(lead).toContain("Pare quando a porta abrir")
        expect(lead).toContain("Alguém os segue")
    })

    it("parar com a tela atrasada não derruba a rodada nova", async () => {
        await seed()
        await start([ONE])
        const seen = (await load()).run!.revision
        await post("cancel")
        await start([ONE])
        expect((await read(api(`${ONE}/cancel`, "POST", {}, { rev: seen }), 409)).code).toBe("REVISION_CONFLICT")
        expect((await load()).run!.state).toBe("running")
        await post("cancel")
        expect((await load()).run!.state).toBe("canceled")
    })
})

describe("o que serve de fonte", () => {
    const bare = () => CampaignPlans.create({ campaignId: world.id, ...plan(add("Capítulo", "chapter"), add("Noite 1", "session", "Capítulo")), revision: 1, editedAt: new Date(), updatedBy: U.gm })

    it("sem material nem resumo, o que o grupo já viveu basta, também no modo Fiel", async () => {
        const told = await addEntry({ kind: "event", title: "Chegamos à vila", body: "O grupo chegou a Vallaki.", happened: true, visibility: { mode: "party", memberIds: [] } })
        await bare()
        ai.answers.outline = (prompt) => {
            const cite = block(prompt, "fatos").split("\n").find((row) => row.includes("Vallaki"))!.split(" | ")[0]!
            return { scenes: [{ is: null, title: "Vallaki", type: "social", required: true, minutes: 60, summary: [{ text: "O grupo está em Vallaki.", cites: [cite], invented: false }], involved: [], covers: [] }], clues: [] }
        }
        ai.answers.scene = (prompt) => {
            const cite = block(prompt, "fatos").split("\n").find((row) => row.includes("Vallaki"))!.split(" | ")[0]!
            return { development: [{ text: "A vila observa o grupo.", cites: [cite], invented: false }] }
        }
        const dto = await run([ONE], { freedom: "faithful" })
        expect(dto.run).toMatchObject({ state: "ready", failure: null })
        expect(blockIn(dto, "development").content.text).toBe("A vila observa o grupo.")
    })

    it("sem nada em lugar nenhum, avisa e não gasta", async () => {
        await bare()
        const dto = await run()
        expect(dto.run).toMatchObject({ state: "failed", failure: expect.any(String) })
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("a lista traz os trechos da última preparação, e escolher nenhum também conta", async () => {
        const book = await addMaterial(world.id, "Livro", BOOK)
        await seed()
        const scopesOf = async () => (await list()).sessions.map((row) => row.scopes)
        expect(await scopesOf()).toEqual([null, null, null])
        const scope = { materialId: book, from: 1, to: 1 }
        await run([ONE], { sessions: [{ id: ONE, revision: 0, scopes: [scope] }] })
        await run([TWO], { sessions: [{ id: TWO, revision: 0, scopes: [] }] })
        // Escrever à mão não é escolher as fontes.
        await onScene({ type: "add", id: randomUUID(), title: "Cena", index: null }, 200, THREE)
        expect(await scopesOf()).toEqual([[{ ...scope, version: 1 }], [], null])
    })

    it("preparar de novo lê a versão do material que valeu da última vez, mesmo com outra mais nova", async () => {
        const book = await addMaterial(world.id, "Livro", BOOK)
        await seed()
        await run([ONE], { sessions: [{ id: ONE, revision: 0, scopes: [{ materialId: book, from: 1, to: 1 }] }] })
        await addVersion(world.id, book, "Uma taverna alegre à beira do lago.")
        const last = async () => (await list()).sessions[0]!
        const again = async () => ({ sessions: [{ id: ONE, revision: (await last()).run!.revision, scopes: (await last()).scopes }] })
        expect(await last()).toMatchObject({ scopes: [{ materialId: book, version: 1, from: 1, to: 1 }], lost: [] })
        expect(((await read(api("estimate", "POST", body([ONE], await again())))) as PrepEstimateDto).sessions[0]!.scopes).toMatchObject([{ materialId: book, version: 1 }])
        ai.generate.mockClear()
        expect((await run([ONE], await again())).config.scopes).toMatchObject([{ materialId: book, version: 1 }])
        // A mesma versão já estava lida e paga; a nova não foi aberta.
        expect(promptsOf("read")).toEqual([])
        expect(ai.generate.mock.calls.some(([call]) => call.prompt.includes("taverna alegre"))).toBe(false)
    })

    it("dois trechos do mesmo livro leem cada um a sua versão, na estimativa, no pedido e na origem", async () => {
        const second = async (material: string, version: number, text: string) => {
            const { _id: id } = (await versions().findOneAndUpdate({ material, version }, { $set: { total: 2, counts: { total: 2, done: 2 } } as never }))!
            const { _id: _page, ...page } = (await parts().findOne({ version: id, n: 1 }))!
            await parts().insertOne({ ...page, _id: `${id}:2`, n: 2, label: "Página 2", text })
        }
        const book = await addMaterial(world.id, "Livro", "A cripta fica sob o moinho.")
        await second(book, 1, "O poço secou no verão.")
        await addVersion(world.id, book, "A cripta fica sob a torre.")
        await second(book, 2, "O poço transborda desde a chuva.")
        await seed()
        const quotes = ["A cripta fica sob o moinho", "O poço secou no verão", "A cripta fica sob a torre", "O poço transborda desde a chuva"]
        ai.answers.read = (prompt) => ({ facts: quotes.filter((quote) => prompt.includes(quote)).map((quote) => ({ kind: "location", name: "Lugar", text: `${quote}.`, passage: "S1", quote })) })
        const told = (prompt: string) => quotes.filter((quote) => block(prompt, "fatos").includes(quote)).map((quote) => part(`${quote}!`, [code(block(prompt, "fatos"), quote)]))
        ai.answers.outline = (prompt) => ({ scenes: [{ is: null, title: "O poço", type: "exploration", required: true, minutes: 60, summary: told(prompt), involved: [], covers: [] }], clues: [] })
        ai.answers.scene = (prompt) => ({ development: told(prompt) })
        const scopes = [{ materialId: book, version: 1, from: 1, to: 1 }, { materialId: book, version: 2, from: 2, to: 2 }]
        const estimate = async (rows: unknown[]) => (await read(api("estimate", "POST", body([ONE], { sessions: [{ id: ONE, revision: 0, scopes: rows }] })))) as PrepEstimateDto
        const nothing = (await estimate([])).calls
        const both = await estimate(scopes)
        expect([both.sessions[0]!.scopes, both.calls - nothing]).toMatchObject([scopes, 2])

        const dto = await run([ONE], { sessions: [{ id: ONE, revision: 0, scopes }] })
        const sent = promptsOf("read").join("\n")
        expect(quotes.filter((quote) => sent.includes(quote))).toEqual([quotes[0], quotes[3]])
        expect(blockIn(dto, "development").trace.flatMap((row) => row.sources)).toMatchObject([{ materialId: book, version: 1, part: 1 }, { materialId: book, version: 2, part: 2 }])
        // O que a estimativa contou é exatamente o que foi lido: nada mais falta pagar.
        expect((await estimate(scopes)).calls).toBe(nothing)
    })

    it("material juntado a outro segue na mesma leitura, e versão que saiu da campanha pede nova escolha", async () => {
        const [book, other] = [await addMaterial(world.id, "Livro", BOOK), await addMaterial(world.id, "Outro", "Uma taverna.")]
        await seed()
        await run([ONE], { sessions: [{ id: ONE, revision: 0, scopes: [{ materialId: book, from: 1, to: 1 }] }] })
        await versions().updateOne({ material: book }, { $set: { material: other, version: 2 } })
        await materials().updateOne({ _id: book }, { $set: { movedTo: { materialId: other, version: 2 } } })
        expect((await list()).sessions[0]).toMatchObject({ scopes: [{ materialId: other, version: 2, from: 1, to: 1 }], lost: [] })

        await versions().updateOne({ material: other, version: 2 }, { $set: { state: "removing" } })
        const { scopes, lost, run: last } = (await list()).sessions[0]!
        expect([scopes, lost]).toEqual([[{ materialId: book, version: 1, from: 1, to: 1 }], [{ materialId: book, version: 1 }]])
        ai.generate.mockClear()
        const refused = (await start([ONE], { sessions: [{ id: ONE, revision: last!.revision, scopes: [{ materialId: other, version: 2, from: 1, to: 1 }] }] }, 400)) as { error: string }
        expect(refused.error).toContain("Escolha o trecho de novo")
        expect((await load()).run!.state).toBe("ready")
        expect(ai.generate).not.toHaveBeenCalled()
    })
})

describe("preparar de novo", () => {
    it("troca o intocado, sugere ao lado do editado e não mexe no travado, no removido nem na cena do mestre", async () => {
        await addEntry({ title: "Mira", body: "Guia." })
        await seed()
        const first = await run()
        const fight = blockIn(first, "encounter")
        const edited = { ...fight.content, terrain: "Uma ponte de cordas." }
        await onBlock(fight, { type: "edit", content: edited })
        await onBlock(blockIn(first, "npc"), { type: "lock", locked: true })
        await onBlock(blockIn(first, "alternative", "chegada"), { type: "remove" })
        await onScene({ type: "edit", id: sceneIn(first, "desvio").id, title: "O moinho", summary: "Meu." })
        ai.take = 2
        const second = await run()

        expect(second.scenes.map((row) => row.id)).toEqual(first.scenes.map((row) => row.id))
        expect(sceneIn(second, "O moinho").summary).toBe("Meu.")
        expect(blockIn(second, "development", "chegada").content.text).toContain("(2)")
        expect(blockIn(second, "npc")).toMatchObject({ locked: true, suggestion: null, content: { knows: "A porta pede sangue. (1)" } })
        expect(blockIn(second, "encounter")).toMatchObject({ id: fight.id, content: { terrain: "Uma ponte de cordas." }, suggestion: { reason: "update", content: { terrain: "Corredor estreito. (2)" } } })
        expect(second.blocks.filter((row) => row.content.kind === "encounter")).toHaveLength(1)
        expect(blockIn(second, "alternative", "chegada")).toBeUndefined()

        const used = await onBlock(blockIn(second, "encounter"), { type: "suggestion", use: true })
        expect(blockIn(used, "encounter")).toMatchObject({ suggestion: null, content: { terrain: "Corredor estreito. (2)" } })
    })

    it("o que o mestre muda enquanto a IA escreve continua valendo", async () => {
        await seed()
        const first = await run()
        const text = blockIn(first, "opening")
        ai.take = 2
        ai.before = async (stage) => {
            if (stage !== "frame") return
            ai.before = null
            await onBlock(text, { type: "edit", content: { ...text.content, text: "Meu começo." } })
            await mutate(remove("Noite 3"))
        }
        const second = await run()
        expect(blockIn(second, "opening")).toMatchObject({ content: { text: "Meu começo." }, suggestion: { content: { text: "Um sino toca. (2)" } } })
        expect(planTree(await content()).byId.has(THREE)).toBe(false)
    })

    it("para quando a sessão sai do plano, já aconteceu ou o acesso muda, sem gravar nada", async () => {
        const told = await addEntry({ kind: "event", title: "Aconteceu", happened: true, visibility: { mode: "party", memberIds: [] } })
        await seed()
        const stops: [string, () => Promise<unknown>][] = [[ONE, () => mutate(update("Noite 1", { entryId: told.id }))], [TWO, () => mutate(remove("Noite 2"))], [THREE, async () => void (access.lost = true)]]
        for (const [id, stop] of stops) {
            await start([id])
            ai.before = async (stage) => {
                if (stage !== "frame") return
                ai.before = null
                await stop()
            }
            await work()
            access.lost = false
            expect(await sessionPreps().findOne({ _id: id })).toMatchObject({ state: "failed", failure: "access" })
        }
        expect(await sessionBlocks().countDocuments({})).toBe(0)
        expect((await content()).nodes.filter((node) => node.kind === "scene")).toEqual([])
    })

    it("a retomada conta e acorda só o que ficou parado", async () => {
        await seed()
        await start([ONE])
        ai.before = async (stage) => {
            if (stage === "scene") throw new Error("queda")
        }
        await sweep()
        expect(calls()).toContain("outline")
        ai.before = null
        ai.generate.mockClear()
        await sessionPreps().updateOne({ _id: ONE }, { $set: { claim: "morto", until: Date.now() - 1, next: 0 } })
        expect(await recoverPreps()).toBe(1)
        await vi.waitFor(async () => expect((await sessionPreps().findOne({ _id: ONE }))!.state).toBe("ready"))
        // O que já tinha sido pago antes da queda não é pedido de novo.
        expect(calls()).not.toContain("outline")
        expect(await recoverPreps()).toBe(0)
    })
})

describe("um trecho de cada vez", () => {
    it("refazer uma cena não toca nas outras", async () => {
        await seed()
        const first = await run()
        ai.take = 2
        ai.generate.mockClear()
        await post("rewrite", { mode: "redo", target: { type: "scene", id: sceneIn(first, "encontro").id }, guidance: "Mais tensa." })
        await work()
        const second = await load()
        expect(calls()).toEqual(["scene"])
        expect(block(promptsOf("scene")[0]!, "orientacao")).toContain("Mais tensa.")
        expect(blockIn(second, "encounter").content.terrain).toContain("(2)")
        const rest = (dto: SessionPrepDto) => dto.blocks.filter((row) => row.sceneId !== sceneIn(first, "encontro").id)
        expect(rest(second)).toEqual(rest(first))
        expect(second.scenes.map((row) => row.title)).toEqual(first.scenes.map((row) => row.title))
    })

    it("refazer sem orientação escreve de novo todas as vezes, mesmo com o pedido igual", async () => {
        await seed()
        const scene = sceneIn(await run(), "desvio").id
        const textOf = (dto: SessionPrepDto) => dto.blocks.find((row) => row.sceneId === scene && row.content.kind === "development")!.content
        for (const take of [2, 3]) {
            ai.take = take
            await post("rewrite", { mode: "redo", target: { type: "scene", id: scene }, guidance: "" })
            await work()
            expect(textOf(await load())).toMatchObject({ text: expect.stringContaining(`(${take})`) })
        }
    })

    it("preparar de novo sem mudar nada escreve de novo, sem pagar a leitura outra vez", async () => {
        const book = await addMaterial(world.id, "Livro", BOOK)
        await seed()
        const again = async (take: number) => {
            ai.take = take
            ai.generate.mockClear()
            const { run: before } = await load()
            return run([ONE], { sessions: [{ id: ONE, revision: before?.revision ?? 0, scopes: [{ materialId: book, from: 1, to: 1 }] }] })
        }
        await again(1)
        for (const take of [2, 3]) {
            const dto = await again(take)
            expect(blockIn(dto, "opening").content.text).toContain(`(${take})`)
            expect(calls()).not.toContain("read")
        }
    })

    it("aprofunda, pede alternativa e refaz; trecho travado recusa", async () => {
        await addEntry({ title: "Mira", body: "Guia." })
        await seed()
        let dto = await run()
        const ask = async (mode: string, row: PrepBlockDto) => {
            await post("rewrite", { mode, target: { type: "block", id: row.id }, guidance: "" })
            await work()
            return load()
        }
        ai.take = 2
        dto = await ask("deepen", blockIn(dto, "opening"))
        expect(blockIn(dto, "opening").content.text).toBe("Um sino toca. (1)\n\nOutra versão. (2)")
        ai.take = 3
        dto = await ask("alternative", blockIn(dto, "opening"))
        expect(blockIn(dto, "opening")).toMatchObject({ content: { text: expect.stringContaining("(1)") }, suggestion: { reason: "alternative", content: { text: "Outra versão. (3)" } } })
        dto = await ask("redo", blockIn(dto, "npc"))
        expect(blockIn(dto, "npc").content).toMatchObject({ title: "Mira", knows: "A porta pede sangue. (3)", ref: { type: "entry" } })
        dto = await onBlock(blockIn(dto, "npc"), { type: "lock", locked: true })
        expect((await post("rewrite", { mode: "redo", target: { type: "block", id: blockIn(dto, "npc").id }, guidance: "" }, 409)).code).toBe("INVALID_STATE")
        await post("rewrite", { mode: "deepen", target: { type: "scene", id: dto.scenes[0]!.id }, guidance: "" }, 400)
    })
})

describe("edição", () => {
    it("escreve à mão sem IA, reordena, muda de cena e guarda a cena removida para restaurar", async () => {
        await seed()
        const [a, b] = [randomUUID(), randomUUID()]
        await onScene({ type: "add", id: a, title: "Cena A", index: null })
        let dto = await onScene({ type: "add", id: b, title: "Cena B", index: 0 })
        expect(dto.scenes.map((row) => row.title)).toEqual(["Cena B", "Cena A"])
        expect(dto.run).toMatchObject({ manual: true, state: "ready" })
        const write = (id: string, sceneId: string | null, data: unknown, status = 200) => read(api(`${ONE}/blocks`, "POST", { id, sceneId, index: null, content: data }), status) as ReturnType<typeof onScene>
        const [x, y] = [randomUUID(), randomUUID()]
        await write(x, a, { ...emptyBlock("development"), text: "Um." })
        dto = await write(y, a, { ...emptyBlock("notes"), text: "Dois." })
        await write(randomUUID(), a, emptyBlock("hook"), 400)
        await write(randomUUID(), null, emptyBlock("npc"), 400)
        await write(randomUUID(), a, { ...emptyBlock("npc", "Ninguém"), ref: { type: "entry", id: "f".repeat(24) } }, 400)
        dto = await onBlock(dto.blocks.find((row) => row.id === y)!, { type: "move", sceneId: a, index: 0 })
        expect(dto.blocks.filter((row) => row.sceneId === a).sort((m, n) => m.order - n.order).map((row) => row.id)).toEqual([y, x])
        dto = await onBlock(dto.blocks.find((row) => row.id === y)!, { type: "move", sceneId: b, index: 0 })
        expect(dto.blocks.find((row) => row.id === y)!.sceneId).toBe(b)
        dto = await onScene({ type: "move", id: b, index: 1 })
        expect(dto.scenes.map((row) => row.title)).toEqual(["Cena A", "Cena B"])

        dto = await onScene({ type: "remove", id: a })
        expect(dto.scenes.map((row) => row.title)).toEqual(["Cena B"])
        const versions = (await read(api(`${ONE}/versions`))) as PrepVersionDto[]
        const detail = (await read(api(`${ONE}/versions/${versions[0]!.version}`))) as PrepVersionDetailDto
        expect(detail.script).toMatchObject({ scenes: [{ title: "Cena A" }, { title: "Cena B" }], blocks: { length: 2 } })
        dto = await post(`versions/${versions[0]!.version}/restore`, { blockId: null })
        expect(dto.scenes.map((row) => row.title)).toEqual(["Cena A", "Cena B"])
        expect(dto.blocks.find((row) => row.id === x)!.content).toMatchObject({ text: "Um." })
        expect(ai.generate).not.toHaveBeenCalled()
        expect(await CampaignPlanVersions.countDocuments({ campaignId: world.id })).toBeGreaterThan(0)
    })

    it("duas abas: a revisão antiga do trecho é recusada, e mexer no vizinho não atrapalha", async () => {
        await seed()
        const dto = await run()
        const [opening, hook] = [blockIn(dto, "opening"), blockIn(dto, "hook")]
        await onBlock(opening, { type: "edit", content: { ...opening.content, text: "Aba 1." } })
        expect((await onBlock(opening, { type: "edit", content: { ...opening.content, text: "Aba 2." } }, 409)).code).toBe("REVISION_CONFLICT")
        await onBlock(hook, { type: "edit", content: { ...hook.content, text: "Outro gancho." } })
        await onBlock(blockIn(await load(), "opening"), { type: "edit", content: emptyBlock("hook") }, 400)
        const stale = dto.planRevision
        await onScene({ type: "edit", id: dto.scenes[0]!.id, title: "Novo nome", summary: "" })
        await read(api(`${ONE}/scenes`, "POST", { type: "remove", id: dto.scenes[0]!.id }, { rev: stale }), 409)
        expect(blockIn(await load(), "opening").content.text).toBe("Aba 1.")
    })

    it("restaurar não tira de outra sessão o trecho que foi para ela", async () => {
        await seed()
        const first = await run()
        await post("versions", { name: "Antes" })
        const moved = blockIn(first, "development", "chegada")
        const target = sceneIn(first, "desvio").id
        await onBlock(moved, { type: "move", sceneId: target, index: 0 })
        await edit({ type: "move", id: target, parentId: TWO, index: null })
        const there = (dto: SessionPrepDto) => dto.blocks.find((row) => row.id === moved.id)
        expect(there(await load(TWO))).toMatchObject({ sceneId: target })
        const { version } = ((await read(api(`${ONE}/versions`))) as PrepVersionDto[]).find((row) => row.name === "Antes")!
        expect((await post(`versions/${version}/restore`, { blockId: moved.id }, 409)).code).toBe("INVALID_STATE")
        const back = await post(`versions/${version}/restore`, { blockId: null })
        expect(there(back)).toBeUndefined()
        expect(blockIn(back, "opening")).toBeTruthy()
        expect(there(await load(TWO))).toMatchObject({ sceneId: target, content: moved.content })
    })

    it("a cena removida volta com a imagem que tinha, se ela ainda existir", async () => {
        const [kept, lost] = [await picture(), await picture()]
        await seed(add("Com mapa", "scene", "Noite 1", { imageId: kept }), add("Sem mapa", "scene", "Noite 1", { imageId: lost }))
        for (const name of ["Com mapa", "Sem mapa"]) await onScene({ type: "remove", id: P(name) })
        await Assets.deleteOne({ _id: lost })
        const imageOf = async (name: string) => (await content()).nodes.find((node) => node.id === P(name))?.imageId ?? null
        expect(await imageOf("Com mapa")).toBeNull()
        const oldest = ((await read(api(`${ONE}/versions`))) as PrepVersionDto[]).at(-1)!
        expect((await post(`versions/${oldest.version}/restore`, { blockId: null })).scenes).toHaveLength(2)
        expect([await imageOf("Com mapa"), await imageOf("Sem mapa")]).toEqual([kept, null])
    })

    it("guarda galeria e cartão no texto, com a imagem para mostrar, e recusa a de outra campanha", async () => {
        const [own, foreign] = [await picture(), await picture(world.other)]
        const mira = await addEntry({ title: "Mira" })
        await seed()
        const id = randomUUID()
        const gallery = (image: string) => `> [!galeria] Vistas\n> - ![Mapa](#diario-imagem:${image})\n\n> [!cartoes] Quem\n> - [Mira](#diario:npc:${mira.id})`
        const write = (text: string, status = 200) => read(api(`${ONE}/blocks`, "POST", { id, sceneId: null, index: null, content: { ...emptyBlock("opening"), text } }), status) as Promise<SessionPrepDto>
        await write(gallery(foreign), 400)
        await write(gallery(own))
        const dto = await load()
        expect(blockIn(dto, "opening").content.text).toBe(gallery(own))
        expect(dto.images).toEqual([expect.objectContaining({ id: own, name: "Mapa", url: expect.stringContaining(`/media/${own}/file`) })])
        expect(dto.entries).toEqual([expect.objectContaining({ id: mira.id })])
        // A imagem que saiu da biblioteca depois não impede de mexer no resto do texto.
        await Assets.deleteOne({ _id: own })
        await onBlock(blockIn(dto, "opening"), { type: "edit", content: { ...blockIn(dto, "opening").content, text: `${gallery(own)}\n\nMais.` } })
        expect((await load()).images).toEqual([])
    })

    it("volta só um trecho e nunca muda a cena já jogada", async () => {
        const told = await addEntry({ kind: "event", title: "A chegada", happened: true, visibility: { mode: "party", memberIds: [] } })
        await seed()
        const first = await run()
        await post("versions", { name: "Boa" })
        const opening = blockIn(first, "opening")
        await onBlock(opening, { type: "edit", content: { ...opening.content, text: "Pior." } })
        await onBlock(blockIn(first, "hook"), { type: "edit", content: { ...blockIn(first, "hook").content, text: "Melhor." } })
        const { version } = ((await read(api(`${ONE}/versions`))) as PrepVersionDto[]).find((row) => row.name === "Boa")!
        const one = await post(`versions/${version}/restore`, { blockId: opening.id })
        expect([blockIn(one, "opening").content.text, blockIn(one, "hook").content.text]).toEqual(["Um sino toca. (1)", "Melhor."])

        const played = sceneIn(first, "chegada")
        const text = blockIn(first, "development", "chegada")
        await onBlock(text, { type: "edit", content: { ...text.content, text: "Como foi." } })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: (await content()).nodes.map((node) => (node.id === played.id ? { ...node, entryId: told.id } : node)) }, $inc: { revision: 1 } })
        expect((await onBlock(blockIn(await load(), "development", "chegada"), { type: "remove" }, 409)).code).toBe("PLAN_LIVED")
        expect((await onScene({ type: "remove", id: played.id }, 409)).code).toBe("PLAN_LIVED")
        const back = await post(`versions/${version}/restore`, { blockId: null })
        expect(blockIn(back, "development", "chegada").content.text).toBe("Como foi.")
        expect(blockIn(back, "hook").content.text).toContain("Alguém os segue")
        expect(sceneIn(back, "chegada").played).toBe(true)

        // Desmarcar "Aconteceu" no diário devolve a cena à preparação, mesmo com a entrada ainda ligada.
        await JournalEntries.updateOne({ _id: told.id }, { $set: { happened: false } })
        const free = await load()
        expect(sceneIn(free, "chegada").played).toBe(false)
        await onBlock(blockIn(free, "development", "chegada"), { type: "edit", content: { ...blockIn(free, "development", "chegada").content, text: "Outra vez." } })
        expect(blockIn(await load(), "development", "chegada").content.text).toBe("Outra vez.")
    })
})

describe("o roteiro acompanha o plano", () => {
    it("a cena levada para outra sessão leva o que é dela", async () => {
        await seed()
        const dto = await run()
        const fight = sceneIn(dto, "encontro")
        await edit({ type: "move", id: fight.id, parentId: TWO, index: null })
        expect(blockIn(await load(TWO), "encounter")).toMatchObject({ sceneId: fight.id })
        expect((await load()).scenes).toHaveLength(2)
        expect(blockIn(await load(), "encounter")).toBeUndefined()
    })

    it("unir duas sessões junta os roteiros, e desfazer pela versão continua possível", async () => {
        await seed()
        await run([ONE, TWO])
        const scenes = (await load(TWO)).scenes
        await edit(...scenes.map((scene): PlanCommand => ({ type: "move", id: scene.id, parentId: ONE, index: null })), remove("Noite 2"))
        const joined = await load()
        expect(joined.scenes).toHaveLength(6)
        expect(joined.blocks.filter((row) => row.content.kind === "hook")).toHaveLength(2)
        expect(new Set(joined.blocks.filter((row) => !row.sceneId).map((row) => row.order)).size).toBe(joined.blocks.filter((row) => !row.sceneId).length)
        expect(await sessionVersions().countDocuments({ sessionId: ONE })).toBeGreaterThan(0)
    })
})

describe("unir sessões sem cenas", () => {
    it("o que estava só no começo e no fim da segunda entra no roteiro da primeira", async () => {
        await seed()
        for (const [id, text] of [[ONE, "Da primeira."], [TWO, "Da segunda."]] as const) for (const kind of ["opening", "hook"] as const) await read(api(`${id}/blocks`, "POST", { id: randomUUID(), sceneId: null, index: null, content: { ...emptyBlock(kind), text } }))
        await edit(...mergeCommands(await content(), ONE, new Set()))
        const joined = await load()
        expect(joined.blocks.filter((row) => row.content.kind === "hook").map((row) => (row as Row<"hook">).content.text).sort()).toEqual(["Da primeira.", "Da segunda."])
        expect(joined.blocks.filter((row) => row.content.kind === "opening")).toHaveLength(2)
        await read(api(TWO), 404)
    })

    const write = (id: string, kind: "opening" | "hook", text: string) => read(api(`${id}/blocks`, "POST", { id: randomUUID(), sceneId: null, index: null, content: { ...emptyBlock(kind), text } }))
    const texts = async (id: string) => (await load(id)).blocks.map((row) => (row as Row<"hook">).content.text).sort()
    const planVersions = async () => (await CampaignPlanVersions.find({ campaignId: world.id }).sort({ version: -1 }).lean()).map((row) => row.version)
    const restorePlan = async (version: number) => read(planApi(`versions/${version}/restore`, "POST", {}, { rev: (await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>())!.revision, operation: op() }))

    it("voltar o plano para antes da união devolve à segunda o que era dela, com o que foi editado depois", async () => {
        await seed()
        await write(ONE, "opening", "Da primeira.")
        await write(TWO, "opening", "Da segunda.")
        await write(TWO, "hook", "Gancho da segunda.")
        await edit(...mergeCommands(await content(), ONE, new Set()))
        const [split] = await planVersions()
        const hook = blockIn(await load(), "hook")
        await onBlock(hook, { type: "edit", content: { ...hook.content, text: "Gancho reescrito." } })
        await write(ONE, "hook", "Escrito já unida.")
        await restorePlan(split!)
        const [joined] = await planVersions()
        expect(await texts(ONE)).toEqual(["Da primeira.", "Escrito já unida."])
        expect(await texts(TWO)).toEqual(["Da segunda.", "Gancho reescrito."])

        // O roteiro de antes da união também volta pela versão da própria sessão.
        const [copy] = (await read(api(`${TWO}/versions`))) as PrepVersionDto[]
        await post(`versions/${copy!.version}/restore`, { blockId: null }, 200, TWO)
        expect(await texts(TWO)).toEqual(["Da segunda.", "Gancho da segunda."])
        expect(await texts(ONE)).toEqual(["Da primeira.", "Escrito já unida."])

        // Ir e voltar entre as duas versões do plano nunca deixa um texto para trás.
        for (let i = 0; i < 2; i++) {
            await restorePlan(joined!)
            expect(await texts(ONE)).toHaveLength(4)
            await read(api(TWO), 404)
            await restorePlan(split!)
            expect([await texts(ONE), await texts(TWO)]).toEqual([["Da primeira.", "Escrito já unida."], ["Da segunda.", "Gancho da segunda."]])
        }
    })

    it("uniões em sequência se desfazem até a sessão em que cada trecho nasceu", async () => {
        await seed()
        for (const [id, text] of [[ONE, "Um."], [TWO, "Dois."], [THREE, "Três."]] as const) await write(id, "hook", text)
        await edit(...mergeCommands(await content(), TWO, new Set()))
        const [apart] = await planVersions()
        await edit(...mergeCommands(await content(), ONE, new Set()))
        const [half] = await planVersions()
        expect(await texts(ONE)).toEqual(["Dois.", "Três.", "Um."])
        await restorePlan(half!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([["Um."], ["Dois.", "Três."]])
        await edit(...mergeCommands(await content(), ONE, new Set()))
        await restorePlan(apart!)
        expect([await texts(ONE), await texts(TWO), await texts(THREE)]).toEqual([["Um."], ["Dois."], ["Três."]])
    })

    it("voltar a uma união intermediária separa só o que ela ainda não tinha unido", async () => {
        await seed()
        for (const [id, text] of [[ONE, "Um."], [TWO, "Dois."], [THREE, "Três."]] as const) await write(id, "hook", text)
        await edit(...mergeCommands(await content(), TWO, new Set()))
        const [apart] = await planVersions()
        await edit(...mergeCommands(await content(), ONE, new Set()))
        const [half] = await planVersions()
        await restorePlan(apart!)
        const [full] = await planVersions()
        await restorePlan(full!)
        expect(await texts(ONE)).toEqual(["Dois.", "Três.", "Um."])
        const hook = (await load()).blocks.find((row) => (row as Row<"hook">).content.text === "Três.")!
        await onBlock(hook, { type: "edit", content: { ...hook.content, text: "Três, reescrito." } as typeof hook.content })
        await restorePlan(half!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([["Um."], ["Dois.", "Três, reescrito."]])
        await read(api(THREE), 404)
        await restorePlan(apart!)
        expect([await texts(ONE), await texts(TWO), await texts(THREE)]).toEqual([["Um."], ["Dois."], ["Três, reescrito."]])
    })

    it("cada versão do plano lembra as próprias uniões, mesmo que a sessão tenha sido unida a outra depois", async () => {
        await seed()
        for (const [id, text] of [[ONE, "Um."], [TWO, "Dois."], [THREE, "Três."]] as const) await write(id, "hook", text)
        await edit(...mergeCommands(await content(), TWO, new Set()))
        const [apart] = await planVersions()
        await restorePlan(apart!)
        const [withTwo] = await planVersions()
        // Agora a segunda entra na primeira, e a terceira vai direto para ela.
        await edit(...mergeCommands(await content(), ONE, new Set()))
        await edit(...mergeCommands(await content(), ONE, new Set()))
        expect(await texts(ONE)).toEqual(["Dois.", "Três.", "Um."])
        await write(ONE, "hook", "Escrito já unida.")
        await restorePlan(withTwo!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([["Escrito já unida.", "Um."], ["Dois.", "Três."]])
        const [all] = await planVersions()
        await restorePlan(all!)
        expect(await texts(ONE)).toEqual(["Dois.", "Escrito já unida.", "Três.", "Um."])
        expect(new Set((await load()).blocks.map((row) => row.order)).size).toBe(4)
        expect((await load()).blocks.every((row) => !("home" in row))).toBe(true)
    })

    it("restaurar a versão em que a sessão só foi excluída tira da outra o que era dela, e guarda para quando ela voltar", async () => {
        await seed()
        await write(ONE, "hook", "Um.")
        await write(TWO, "hook", "Dois.")
        await edit({ type: "remove", id: TWO })
        const [apart] = await planVersions()
        await restorePlan(apart!)
        const [deleted] = await planVersions()
        await edit(...mergeCommands(await content(), ONE, new Set()))
        expect(await texts(ONE)).toEqual(["Dois.", "Um."])
        const hook = (await load()).blocks.find((row) => (row as Row<"hook">).content.text === "Dois.")!
        await onBlock(hook, { type: "edit", content: { ...hook.content, text: "Dois, reescrito." } as typeof hook.content })

        await restorePlan(deleted!)
        const [joined] = await planVersions()
        expect(await texts(ONE)).toEqual(["Um."])
        await read(api(TWO), 404)
        // Mudar o plano depois não a traz de volta para a primeira.
        await edit({ type: "update", id: ONE, changes: { title: "Noite um" } })
        expect(await texts(ONE)).toEqual(["Um."])

        await restorePlan(joined!)
        expect(await texts(ONE)).toEqual(["Dois, reescrito.", "Um."])
        await restorePlan(deleted!)
        await restorePlan(apart!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([["Um."], ["Dois, reescrito."]])
    })

    it("a versão salva de um plano de antes das uniões já diz que não tinha nenhuma", async () => {
        await seed()
        await edit({ type: "remove", id: TWO })
        // Como a campanha estava antes da atualização: nem o plano nem as versões guardavam uniões.
        await CampaignPlans.collection.updateMany({}, { $unset: { joins: "" } })
        await CampaignPlanVersions.collection.updateMany({}, { $unset: { joins: "" } })
        const [apart] = await planVersions()
        await read(planApi("versions", "POST", { kind: "manual", name: "Sem a segunda" }, { rev: (await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>())!.revision, operation: op() }), 201)
        const [named] = await planVersions()
        expect(await CampaignPlanVersions.findOne({ campaignId: world.id, version: named! }).lean()).toMatchObject({ kind: "manual", joins: {} })

        await restorePlan(apart!)
        await write(TWO, "hook", "Dois.")
        await edit(...mergeCommands(await content(), ONE, new Set()))
        expect(await texts(ONE)).toEqual(["Dois."])
        await restorePlan(named!)
        expect(await texts(ONE)).toEqual([])
        await read(api(TWO), 404)
        await restorePlan(apart!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([[], ["Dois."]])
    })

    it("a versão restaurada não ganha uma união só porque a cena estava na outra sessão", async () => {
        await seed(add("Portão", "scene", "Noite 1"))
        await write(TWO, "hook", "Dois.")
        await edit({ type: "remove", id: TWO })
        const [apart] = await planVersions()
        await restorePlan(apart!)
        const [deleted] = await planVersions()
        await edit({ type: "move", id: P("Portão"), parentId: TWO, index: 0 })
        await restorePlan(deleted!)
        expect(await texts(ONE)).toEqual([])
        await restorePlan(apart!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([[], ["Dois."]])
    })

    it("numa sequência de uniões, volta para a versão em que a do meio foi excluída sem levar nada para a primeira", async () => {
        await seed()
        for (const [id, text] of [[ONE, "Um."], [TWO, "Dois."], [THREE, "Três."]] as const) await write(id, "hook", text)
        await edit(...mergeCommands(await content(), TWO, new Set()))
        await edit({ type: "remove", id: TWO })
        const [half] = await planVersions()
        await restorePlan(half!)
        const [deleted] = await planVersions()
        await edit(...mergeCommands(await content(), ONE, new Set()))
        expect(await texts(ONE)).toEqual(["Dois.", "Três.", "Um."])
        await restorePlan(deleted!)
        expect(await texts(ONE)).toEqual(["Um."])
        await restorePlan(half!)
        expect([await texts(ONE), await texts(TWO)]).toEqual([["Um."], ["Dois.", "Três."]])
    })

    it("o trecho que o mestre pôs numa cena fica com ela; se a cena sai, volta para a sessão dele", async () => {
        await seed(add("Portão", "scene", "Noite 1"))
        await read(api(`${TWO}/blocks`, "POST", { id: randomUUID(), sceneId: null, index: null, content: { ...emptyBlock("notes"), text: "Fica." } }))
        await read(api(`${TWO}/blocks`, "POST", { id: randomUUID(), sceneId: null, index: null, content: { ...emptyBlock("notes"), text: "Volta." } }))
        await edit(...mergeCommands(await content(), ONE, new Set()))
        const [split] = await planVersions()
        const added = randomUUID()
        await onScene({ type: "add", id: added, title: "Nova", index: null })
        const note = async (text: string) => (await load()).blocks.find((row) => (row as Row<"notes">).content.text === text)!
        await onBlock(await note("Fica."), { type: "move", sceneId: P("Portão"), index: 0 })
        await onBlock(await note("Volta."), { type: "move", sceneId: added, index: 0 })
        await restorePlan(split!)
        expect((await load()).blocks).toMatchObject([{ sceneId: P("Portão"), content: { text: "Fica." } }])
        expect((await load(TWO)).blocks).toMatchObject([{ sceneId: null, content: { text: "Volta." } }])
    })
})

describe("diário e mesa", () => {
    it("cria as fichas pedidas uma vez só, como `Só mestre`, e liga o roteiro a elas", async () => {
        const monster = await goblin()
        await seed()
        const dto = await run()
        const fight = blockIn(dto, "encounter")
        const mira = blockIn(dto, "npc")
        const after = await post("records", { items: [{ blockId: mira.id, rowId: null }, { blockId: fight.id, rowId: fight.content.participants[0]!.id }, { blockId: blockIn(dto, "clue").id, rowId: null }] })
        const entries = await JournalEntries.find({ campaignId: world.id }).lean()
        expect(entries.map((row) => [row.kind, row.draft.title, row.visibility.mode, Boolean(row.publication)]).sort()).toEqual([["clue", "Carta queimada", "master", false], ["npc", "Goblin", "master", false], ["npc", "Mira", "master", false]])
        expect(entries.find((row) => row.draft.title === "Goblin")!.draft.catalog).toMatchObject({ kind: "monster", id: monster })
        expect(entries.find((row) => row.draft.title === "Mira")!.draft.body).toContain("**O que sabe:** A porta pede sangue.")
        expect(blockIn(after, "npc").content.ref).toMatchObject({ type: "entry" })
        expect(blockIn(after, "encounter").content.participants[0]).toMatchObject({ count: 3, ref: { type: "entry" } })
        await post("records", { items: [{ blockId: mira.id, rowId: null }] })
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(3)
        // O jogador não as vê nem fica sabendo delas.
        expect(sceneIn(after, "chegada").resources.find((row) => row.label === "Mira")).toMatchObject({ state: "available" })
    })

    it("duas cartas de mesmo nome viram dois documentos, e nenhuma toma um que já existia", async () => {
        await seed()
        const dto = await run()
        const old = await JournalEntries.create({ campaignId: world.id, operation: op(), kind: "document", createdBy: U.gm, updatedBy: U.gm, visibility: { mode: "party", memberIds: [] }, draft: { title: "Ordens", body: "As antigas." } } as never)
        const row = () => ({ id: randomUUID(), name: "Ordens", ref: null, count: 1, type: "document" as const })
        const letters = [randomUUID(), randomUUID()].map((id, i) => ({ id, rows: i ? [row()] : [row(), row()] }))
        for (const { id, rows } of letters) await post("blocks", { id, sceneId: dto.scenes[0]!.id, index: null, content: { ...emptyBlock("reward", "Malote"), text: `Malote ${id}`, items: rows } })
        const items = letters.flatMap(({ id, rows }) => rows.map((item) => ({ blockId: id, rowId: item.id })))
        const refs = (after: SessionPrepDto) => after.blocks.flatMap(({ id, content }) => (content.kind === "reward" && letters.some((letter) => letter.id === id) ? content.items.map((item) => item.ref?.id ?? null) : []))
        // Uma linha de cada vez: as outras de mesmo nome não pegam carona.
        expect(refs(await post("records", { items: [items[0]] })).filter(Boolean)).toHaveLength(1)
        const all = refs(await post("records", { items }))
        expect(all).toHaveLength(3)
        expect(new Set(all).size).toBe(3)
        expect(all).not.toContain(null)
        expect(all).not.toContain(String(old._id))
        expect(await JournalEntries.countDocuments({ campaignId: world.id, kind: "document", "visibility.mode": "master" })).toBe(3)
    })

    it("a carta que a IA escreve não é ligada pelo nome a um registro que já existe", async () => {
        await seed()
        await addEntry({ kind: "item", title: "Adaga de prata" })
        const scene = ai.answers.scene!
        const items = [{ who: "Adaga de prata", count: 1, type: "special" }, { who: "Adaga de prata", count: 1, type: "document" }]
        ai.answers.scene = (prompt, instructions) => {
            const answer = scene(prompt, instructions) as { rewards: { items: unknown[] }[] }
            return { ...answer, rewards: answer.rewards.map((reward) => ({ ...reward, items })) }
        }
        const rows = blockIn(await run(), "reward").content.items
        expect(rows.map(({ type, ref }) => [type, ref?.type ?? null])).toEqual([["special", "entry"], ["document", null]])
    })

    it("liga imagem ou cena só se for da campanha", async () => {
        await seed()
        const dto = await run()
        const path = `${ONE}/scenes/${dto.scenes[0]!.id}/resource`
        await read(api(path, "POST", { kind: "scene", id: "f".repeat(24) }, { rev: dto.planRevision }), 400)
        await read(api(path, "POST", { kind: "image", id: null }, { rev: dto.planRevision }))
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())

    it("cada sessão do lote é um pedido com o seu desfecho, e as cenas entram como criadas ou aproveitadas", async () => {
        await seed()
        await start([ONE, TWO])
        await work()
        expect(preparation("requests_total")).toEqual({ "session.run/batch": 2, "atlas.build/auto": 1 })
        expect(results("session.run")).toEqual({ ok: 2 })
        expect(preparation("items_total")).toEqual({ "sessions/created": 6 })
        fresh()
        ai.take = 2
        await run()
        expect(preparation("requests_total")).toEqual({ "session.run/one": 1 })
        expect(preparation("items_total")).toEqual({ "sessions/reused": 3 })
    })

    it("a que caiu no meio é retomada, e parar conta como cancelada, uma vez, e não como falha", async () => {
        await seed()
        await start([ONE])
        const { generation } = (await sessionPreps().findOne({ _id: ONE }))!
        await sessionPreps().updateOne({ _id: ONE }, { $set: { claim: "morto", until: Date.now() - 1, metered: { round: generation, at: Date.now() - 600_000 } } })
        await work()
        expect(preparation("resumes_total")).toEqual({ "session.run/interrupted": 1 })
        expect(preparation("operation_duration_seconds_sum")["session.run"]).toBeGreaterThanOrEqual(600)
        fresh()
        await start([ONE])
        await post("cancel")
        await work()
        expect(results("session.run")).toEqual({ cancelled: 1 })
        expect(preparation("failures_total")).toEqual({})
    })

    it("unir a sessão em preparo a outra encerra a rodada dela, só depois de gravado", async () => {
        await seed()
        await start([ONE, TWO])
        await edit(...mergeCommands(await content(), ONE, new Set()))
        await vi.waitFor(() => expect(results("session.run")).toEqual({ cancelled: 1 }))
        await work()
        expect(results("session.run")).toEqual({ cancelled: 1, ok: 1 })
    })

    it("a edição recusada não conta a rodada como parada", async () => {
        await seed()
        await start([ONE, TWO])
        await read(planApi("commands", "POST", { commands: [remove("Noite 2")] }, { rev: 99, operation: op() }), 409)
        await work()
        expect(results("session.run")).toEqual({ ok: 2 })
    })

    it("conta o que o mestre fez com cada trecho da IA, e não o que ele fez com o próprio texto", async () => {
        await addEntry({ title: "Mira", body: "Guia." })
        await seed()
        const first = await run()
        const fight = blockIn(first, "encounter")
        const changed = await onBlock(fight, { type: "edit", content: { ...fight.content, terrain: "Uma ponte de cordas." } })
        await onBlock(blockIn(changed, "encounter"), { type: "edit", content: { ...fight.content, terrain: "Uma ponte de pedra." } })
        await onBlock(blockIn(first, "alternative", "chegada"), { type: "remove" })
        await onBlock(blockIn(first, "npc"), { type: "lock", locked: true })
        expect(preparation("suggestions_total")).toEqual({ "sessions/adjusted": 1, "sessions/discarded": 1 })
        ai.take = 2
        await onBlock(blockIn(await run(), "encounter"), { type: "suggestion", use: true })
        expect(preparation("suggestions_total")).toEqual({ "sessions/adjusted": 1, "sessions/discarded": 1, "sessions/accepted": 1 })
    })

    it("refazer uma cena não conta como uma rodada", async () => {
        await seed()
        const first = await run()
        fresh()
        await post("rewrite", { mode: "redo", target: { type: "scene", id: sceneIn(first, "encontro").id }, guidance: "" })
        await work()
        expect([results("session.redo"), results("session.run"), preparation("requests_total")]).toEqual([{ ok: 1 }, {}, { "session.redo/one": 1 }])
    })

    it("desligada, prepara igual e nada é gravado para ela; ligada, nenhum texto sai", async () => {
        telemetry.configure({ enabled: false })
        await seed()
        expect((await run()).run!.state).toBe("ready")
        expect((await sessionPreps().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        await run()
        expect(results("session.run")).toEqual({ ok: 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Noite|cripta|sino|${world.id}|${U.gm}`))
    })
})
