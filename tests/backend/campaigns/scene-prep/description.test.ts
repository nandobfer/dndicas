import mongoose, { type ClientSession } from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { StreamCall } from "./types"
import { CampaignModel } from "@/features/campaigns/models"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { Maps } from "@/features/campaigns/models/maps"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { sceneDescriptions } from "@/features/campaigns/models/scene-description"
import { scenePreps } from "@/features/campaigns/models/scene-prep"
import { sessionBlocks, type SessionBlockDoc } from "@/features/campaigns/models/session-prep"
import type { PlaceDescriptionDto, PlaceRequest } from "@/features/campaigns/scene-prep/description"
import { settleDescriptions } from "@/features/campaigns/server/scene-prep/describe"
import { recoverPlaces } from "@/features/campaigns/server/scene-prep/recovery"
import { scenePrepRoute } from "@/features/campaigns/server/scene-prep/route"
import { holdPlaceWorker } from "@/features/campaigns/server/scene-prep/wake"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, happen, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

const ai = vi.hoisted(() => ({ available: true, generate: vi.fn() }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", () => ({ generateAiText: ai.generate }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { plan: { enabled: true, provider: "openai", model: "planta", instructions: "Planeje ambientes de RPG conectados e jogáveis." } } }) }))
vi.mock("@/features/ai/server/settings", async (original) => ({ ...(await original<object>()), availability: async () => ({ available: ai.available, reason: null }) }))
type Facts = typeof import("@/features/campaigns/server/plan/facts")
type Between = { access?: () => Promise<void>; played?: () => Promise<void> }
/** Mudança que entra num ponto exato da conclusão: depois de conferir o acesso ou, já na transação, depois de ler se a cena foi jogada. */
const between = vi.hoisted((): Between => ({}))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({
    ...(await original<object>()),
    authorizedUsers: async () => {
        await between.access?.()
        return Object.values((await import("../world/mocks")).U)
    },
}))
vi.mock("@/features/campaigns/server/plan/facts", async (original) => {
    const facts = await original<Facts>()
    return {
        ...facts,
        livedEntries: async (...args: Parameters<Facts["livedEntries"]>) => {
            const lived = await facts.livedEntries(...args)
            if (args[2]) await between.played?.()
            return lived
        },
    }
})

setupWorld()
const [ROAD, SQUARE] = ["A estrada até a cervejaria", "A praça"].map(P) as [string, string]
const SUMMARY = "O grupo sobe a colina até a [Cervejaria do Vale](#diario:6ae2827b3a8b66d141966500), que tem um porão."
const good = { environment: "outdoor", columns: 60, rows: 20, description: "Estrada de terra que sobe uma colina baixa, com cercas quebradas.", outside: ["porão da cervejaria", "porão da cervejaria"] }
const answers = (value: unknown = good) =>
    ai.generate.mockImplementation(async ({ dispatch }: StreamCall) => {
        await dispatch()
        return { text: typeof value === "string" ? value : JSON.stringify(value) }
    })
beforeEach(async () => {
    between.access = between.played = undefined
    holdPlaceWorker(true)
    ai.available = true
    ai.generate.mockReset()
    answers()
    await Promise.all([sceneDescriptions().deleteMany({}), scenePreps().deleteMany({}), sessionBlocks().deleteMany({}), CampaignPlans.deleteMany({})])
    const content = plan(
        add("Capítulo", "chapter", null, { summary: "A vila de Barovia." }),
        add("Noite", "session", "Capítulo"),
        add("A praça", "scene", "Noite", { summary: "Há um quadro de avisos." }),
        add("A estrada até a cervejaria", "scene", "Noite", { summary: SUMMARY }),
        add("O celeiro", "scene", "Noite", { summary: "Um celeiro abandonado." }),
    )
    await CampaignPlans.create({ campaignId: world.id, ...content, revision: 1, editedAt: new Date(), updatedBy: U.gm })
})

const api = caller("scene-prep", scenePrepRoute as unknown as Handler)
const load = (id = ROAD) => read(api(`${id}/description`)) as Promise<PlaceDescriptionDto>
const save = (request: Partial<PlaceRequest>, seen: PlaceDescriptionDto, status = 200) => read(api(`${seen.sceneId}/description/save`, "POST", { ...seen.request, ...request }, { rev: seen.revision }), status) as Promise<PlaceDescriptionDto>
const generate = (seen: PlaceDescriptionDto, status = 202, operation = op()) => read(api(`${seen.sceneId}/description/generate`, "POST", {}, { rev: seen.revision, operation }), status)
const stop = (generation: string, status = 200) => read(api(`${ROAD}/description/stop`, "POST", {}, { operation: generation }), status)
const generated = async (id = ROAD) => {
    await generate(await load(id))
    await settleDescriptions()
    return load(id)
}
const promptOf = (call = 0) => ai.generate.mock.calls[call]![0] as StreamCall
/** Segura a resposta da IA depois do envio, até o teste soltar. */
function hold(value: unknown = good) {
    const gate = { sent: Promise.withResolvers<void>(), free: Promise.withResolvers<void>() }
    ai.generate.mockImplementation(async ({ dispatch, signal }: StreamCall) => {
        await dispatch()
        gate.sent.resolve()
        await Promise.race([gate.free.promise, new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("parou"))))])
        return { text: JSON.stringify(value) }
    })
    return gate
}
const block = (id: string, sceneId: string, content: object, removed = false) => ({ _id: P(id), campaignId: world.id, sessionId: null, sceneId, order: 0, content, trace: [], alerts: [], edited: false, locked: false, removed, suggestion: null, revision: 1, updatedAt: 0 }) as unknown as SessionBlockDoc

describe("o que a IA recebe", () => {
    it("separa a cena do contexto, sem links, IDs, segredos nem criaturas", async () => {
        const place = await addEntry({ kind: "location", title: "Cervejaria do Vale", body: "Prédio de pedra no alto da colina." })
        await sessionBlocks().insertMany([
            block("b1", ROAD, { kind: "aloud", title: "", text: "Cercas quebradas ladeiam a estrada." }),
            block("b2", ROAD, { kind: "notes", title: "", text: "ARMADILHA-SECRETA" }),
            block("b3", ROAD, { kind: "encounter", title: "", ref: null, type: "combat", participants: [], objective: "", terrain: "Carroça tombada.", checks: [], strategies: "LOBOS-ATACAM", escape: "", surrender: "", effects: "" }),
            block("b4", ROAD, { kind: "aloud", title: "", text: "TEXTO-TIRADO" }, true),
        ])
        await generated()
        const { prompt, instructions } = promptOf()
        const [, scene = "", context = ""] = /<CENA>([\s\S]*)<\/CENA>\s*<CONTEXTO>([\s\S]*)<\/CONTEXTO>/.exec(prompt) ?? []
        expect(scene).toContain("O grupo sobe a colina até a Cervejaria do Vale")
        expect(scene).toContain("Cercas quebradas ladeiam")
        expect(scene).toContain("Carroça tombada.")
        expect(scene).not.toContain("Barovia")
        for (const text of ["Cena anterior: A praça", "Cena seguinte: O celeiro", "Capítulo: Capítulo. A vila de Barovia", "Local citado: Cervejaria do Vale. Prédio de pedra"]) expect(context).toContain(text)
        expect(prompt).not.toMatch(/ARMADILHA-SECRETA|LOBOS-ATACAM|TEXTO-TIRADO|#diario|[0-9a-f]{24}/)
        expect(prompt).not.toContain(place.id)
        expect(prompt).not.toContain(ROAD)
        // As instruções da Planta pedem ambientes conectados: não podem induzir salas aqui.
        expect(instructions).not.toContain("conectados")
    })
})

describe("gerar", () => {
    it("preenche o pedido e não cria rascunho, mapa nem preparo, nem mexe no roteiro", async () => {
        const before = await CampaignPlans.findOne({ campaignId: world.id }).lean()
        const dto = await generated()
        expect(dto).toMatchObject({ generating: false, failure: null, changed: false, request: { name: "A estrada até a cervejaria", environment: "outdoor", description: good.description }, suggestion: { outside: ["porão da cervejaria"] } })
        expect(await Versions.countDocuments({ campaignId: world.id })).toBe(0)
        expect(await Maps.countDocuments({ campaignId: world.id })).toBe(0)
        expect(await scenePreps().countDocuments({})).toBe(0)
        expect(await CampaignPlans.findOne({ campaignId: world.id }).lean()).toEqual(before)
        expect(promptOf()).toMatchObject({ provider: "openai", model: "planta", consumption: { origin: "campaign-scene-description", subject: world.id } })
    })
    it("reabrir usa o que está salvo, sem nova chamada; a cena mudar só avisa", async () => {
        await generated()
        await load()
        expect(ai.generate).toHaveBeenCalledTimes(1)
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": ROAD }, { $set: { "nodes.$.summary": "Agora chove." } })
        expect(await load()).toMatchObject({ changed: true, request: { description: good.description } })
        expect(ai.generate).toHaveBeenCalledTimes(1)
    })
    it("a mesma operação e o clique duplo não cobram duas vezes", async () => {
        const gate = hold()
        const [seen, operation] = [await load(), op()]
        await generate(seen, 202, operation)
        await gate.sent.promise
        const saved = await load()
        expect(saved.generating).toBe(true)
        await generate(saved, 202, operation)
        await generate(saved, 409)
        gate.free.resolve()
        await settleDescriptions()
        await generate(await load(), 202, operation)
        await settleDescriptions()
        expect(ai.generate).toHaveBeenCalledTimes(1)
    })
    it("repetir uma operação antiga não paga de novo, mesmo depois de outra geração", async () => {
        const [first, second] = [op(), op()]
        for (const operation of [first, second, first, second]) {
            await generate(await load(), 202, operation)
            await settleDescriptions()
        }
        expect(ai.generate).toHaveBeenCalledTimes(2)
    })
    it("guarda a edição feita durante a geração e deixa o resultado como sugestão", async () => {
        const gate = hold()
        await generate(await load())
        await gate.sent.promise
        const mine = await save({ description: "Escrita por mim." }, await load())
        gate.free.resolve()
        await settleDescriptions()
        expect(await load()).toMatchObject({ revision: mine.revision, generating: false, request: { description: "Escrita por mim.", environment: "indoor" }, suggestion: { description: good.description, environment: "outdoor" } })
    })
    it("mudar só o nome ou as medidas não impede a IA de preencher a descrição", async () => {
        const gate = hold()
        await generate(await load())
        await gate.sent.promise
        await save({ columns: 15, rows: 5 }, await load())
        gate.free.resolve()
        await settleDescriptions()
        expect((await load()).request).toMatchObject({ columns: 15, rows: 5, description: good.description })
    })
    it("quem ainda digitava quando a IA preencheu não perde o texto", async () => {
        await generate(await load())
        const typing = await load()
        await settleDescriptions()
        const saved = await save({ description: "Meu texto." }, { ...typing, revision: 1 })
        expect(saved).toMatchObject({ request: { description: "Meu texto." }, suggestion: { description: good.description } })
        await save({ description: "De outra janela." }, { ...typing, revision: 1 }, 409)
    })
    it("pede o tamanho pela escala, sem impor o do formulário, e preenche colunas e linhas na mesma chamada", async () => {
        const dto = await generated()
        const { prompt } = promptOf()
        expect(prompt).toContain("1.5 m")
        expect(prompt).toContain("inteiros de 2 a 120")
        expect(prompt).not.toMatch(/40 × 30|\b40\b|\b30\b/)
        expect(dto).toMatchObject({ request: { columns: 60, rows: 20, distance: 1.5, unit: "m" }, suggestion: { size: { columns: 60, rows: 20 } } })
        expect(ai.generate).toHaveBeenCalledTimes(1)
        expect((await load()).request).toMatchObject({ columns: 60, rows: 20 })
    })
    it("aceita uma escadaria vertical e regenera por cima do que foi sugestão, não do que o mestre ajustou", async () => {
        answers({ ...good, columns: 12, rows: 28 })
        expect((await generated()).request).toMatchObject({ columns: 12, rows: 28 })
        answers({ ...good, columns: 10, rows: 24 })
        expect((await generated()).request).toMatchObject({ columns: 10, rows: 24 })
        await save({ columns: 14 }, await load())
        answers({ ...good, columns: 9, rows: 20 })
        expect(await generated()).toMatchObject({ request: { columns: 14, rows: 24 }, suggestion: { size: { columns: 9, rows: 20 } } })
    })
    it("a grade do mestre continua dele mesmo quando uma sugestão coincide com ela", async () => {
        answers({ ...good, columns: 10, rows: 24 })
        expect(await generated()).toMatchObject({ manualSize: false, request: { columns: 10, rows: 24 } })
        await save({ columns: 14 }, await load())
        for (const [columns, rows] of [[14, 24], [9, 20]]) {
            answers({ ...good, columns, rows })
            expect(await generated()).toMatchObject({ manualSize: true, request: { columns: 14, rows: 24 }, suggestion: { size: { columns, rows } } })
        }
    })
    it.each([
        ["ao tamanho que a IA tinha preenchido", 60, 20],
        ["ao do formulário em branco", 40, 30],
    ])("voltar à mão %s também é uma escolha do mestre", async (_, columns, rows) => {
        await generated()
        await save({ columns: 50 }, await load())
        await save({ columns, rows }, await load())
        answers({ ...good, columns: 9, rows: 20 })
        expect((await generated()).request).toMatchObject({ columns, rows })
    })
    it("mudar o texto ou o nome não torna a grade manual", async () => {
        await generated()
        await save({ name: "Subida", description: "Meu texto." }, await load())
        answers({ ...good, columns: 9, rows: 20 })
        expect(await generated()).toMatchObject({ manualSize: false, request: { columns: 9, rows: 20 } })
    })
    it("grade diferente da padrão em documento anterior, sem origem, é tratada como do mestre", async () => {
        await generated()
        await sceneDescriptions().updateOne({ _id: ROAD }, { $unset: { sizedBy: 1, "suggestion.size": 1 }, $set: { "request.columns": 16 } })
        expect(await generated()).toMatchObject({ manualSize: true, request: { columns: 16, rows: 20 } })
    })
    it("não preenche o tamanho se a escala mudou durante a geração", async () => {
        const gate = hold()
        await generate(await load())
        await gate.sent.promise
        await save({ distance: 3 }, await load())
        gate.free.resolve()
        await settleDescriptions()
        expect(await load()).toMatchObject({ request: { distance: 3, columns: 40, rows: 30, description: good.description }, suggestion: { size: { columns: 60, rows: 20, distance: 1.5, unit: "m" } } })
    })
    it("com a distância incompleta, a sugestão guarda a escala que a IA de fato recebeu", async () => {
        await save({ distance: 0 }, await load())
        const dto = await generated()
        expect(promptOf().prompt).toContain("1.5 m")
        expect(dto).toMatchObject({ request: { distance: 0, columns: 40, rows: 30 }, suggestion: { size: { columns: 60, rows: 20, distance: 1.5, unit: "m" } } })
    })
    it.each([
        ["abaixo do mínimo", { columns: 1, rows: 20 }],
        ["acima do máximo", { columns: 121, rows: 20 }],
        ["fração", { columns: 20.5, rows: 20 }],
        ["texto", { columns: "20", rows: 20 }],
        ["só um eixo", { columns: 20, rows: undefined }],
    ])("tamanho inválido (%s) não perde a descrição nem muda o pedido", async (_, size) => {
        answers({ ...good, ...size, description: "Praça de 50 × 60 metros." })
        expect(await generated()).toMatchObject({ failure: null, request: { columns: 40, rows: 30, description: "Praça de 50 × 60 metros." }, suggestion: { size: null } })
    })
    it("aceita os limites de 2 e 120", async () => {
        answers({ ...good, columns: 2, rows: 120 })
        expect((await generated()).request).toMatchObject({ columns: 2, rows: 120 })
    })
    it("sugestão anterior, sem tamanho, continua legível e pode ser refeita", async () => {
        await generated()
        await sceneDescriptions().updateOne({ _id: ROAD }, { $unset: { "suggestion.size": 1, sizedBy: 1 }, $set: { "request.columns": 40, "request.rows": 30 } })
        expect(await load()).toMatchObject({ suggestion: { description: good.description, size: null } })
        expect((await generated()).request).toMatchObject({ columns: 60, rows: 20 })
    })
    it("limpa links e identificadores da resposta, e um cifrão não vira comando do banco", async () => {
        answers({ ...good, description: "$request.name <b>Praça</b> com [poço](#diario:abc) 6ae2827b3a8b66d141966500." })
        expect((await generated()).request.description).toBe("$request.name Praça com poço .")
    })
})

describe("falhas", () => {
    it.each([
        ["sem JSON", () => answers("não sei"), /descrição válida/],
        ["ambiente desconhecido", () => answers({ ...good, environment: "lua" }), /descrição válida/],
        ["sem descrição", () => answers({ ...good, description: " " }), /descrição válida/],
        ["limite do provedor", () => ai.generate.mockRejectedValue(new Error("HTTP 429: chave-interna")), /limite de uso/],
        ["erro do provedor", () => ai.generate.mockRejectedValue(new Error("chave-interna")), /escreva à mão/],
    ])("%s: preserva o texto e aceita outra tentativa", async (_name, fail, message) => {
        await save({ description: "Meu texto." }, await load())
        fail()
        const dto = await generated()
        expect(dto).toMatchObject({ generating: false, request: { description: "Meu texto." }, suggestion: null })
        expect(dto.failure).toMatch(message)
        expect(JSON.stringify(dto)).not.toContain("chave-interna")
        answers()
        expect((await generated()).suggestion?.description).toBe(good.description)
    })
    it("IA desligada recusa sem criar nada, e escrever à mão continua valendo", async () => {
        ai.available = false
        expect((await generate(await load(), 409)).code).toBe("AI_UNAVAILABLE")
        expect(await sceneDescriptions().countDocuments({})).toBe(0)
        expect((await save({ description: "À mão." }, await load())).request.description).toBe("À mão.")
    })
    it("parar descarta a resposta tardia, avisa da cobrança e preserva o texto", async () => {
        const gate = hold()
        await generate(await save({ description: "Meu texto." }, await load()))
        await gate.sent.promise
        const stopped = (await stop((await load()).generation!)) as PlaceDescriptionDto
        expect(stopped).toMatchObject({ generating: false, request: { description: "Meu texto." }, suggestion: null })
        expect(stopped.failure).toMatch(/pode ter sido cobrada/)
        gate.free.resolve()
        await settleDescriptions()
        expect(await load()).toEqual(stopped)
    })
    it("parar uma geração que já terminou não cancela a seguinte", async () => {
        const old = hold()
        await generate(await load())
        await old.sent.promise
        const { generation } = await load()
        old.free.resolve()
        await settleDescriptions()
        expect(await stop(generation!)).toMatchObject({ generating: false, failure: null, request: { description: good.description } })
        const next = hold({ ...good, description: "Segunda descrição." })
        await generate(await load())
        await next.sent.promise
        expect((await stop(generation!, 409)).code).toBe("DESCRIPTION_CHANGED")
        expect(await load()).toMatchObject({ generating: true, failure: null })
        next.free.resolve()
        await settleDescriptions()
        expect(await load()).toMatchObject({ generating: false, failure: null, request: { description: "Segunda descrição." } })
    })
    it.each([
        ["a campanha é arquivada", async () => void (await CampaignModel.updateOne({ _id: world.id }, { status: "archived" }))],
        ["a cena é jogada", async (entry: { id: string; revision: number }) => void (await happen(entry.id, entry.revision))],
    ])("depois do envio, se %s, a resposta não muda o pedido", async (_name, change) => {
        const entry = await addEntry({ kind: "event", title: "A estrada ficou para trás" })
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": ROAD }, { $set: { "nodes.$.entryId": entry.id } })
        const seen = await load()
        const gate = hold()
        await generate(seen)
        await gate.sent.promise
        await change(entry)
        gate.free.resolve()
        await settleDescriptions()
        const dto = await load()
        expect(dto).toMatchObject({ canEdit: false, generating: false, request: seen.request, suggestion: null })
        expect(dto.failure).toMatch(/mudou durante a geração/)
    })
    describe("mudança entre a conferência e a gravação da resposta", () => {
        type Entry = { id: string; revision: number }
        /** Gera com a cena ligada a uma entrada e só arma a mudança depois do envio. */
        const during = async (point: "access" | "played", change: (entry: Entry) => Promise<unknown>) => {
            const entry = await addEntry({ kind: "event", title: "A estrada ficou para trás" })
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": ROAD }, { $set: { "nodes.$.entryId": entry.id } })
            const seen = await load()
            const gate = hold()
            await generate(seen)
            await gate.sent.promise
            const changed = vi.fn()
            between[point] = async () => {
                between[point] = undefined
                await change(entry)
                changed()
            }
            gate.free.resolve()
            await settleDescriptions()
            expect(changed).toHaveBeenCalledTimes(1)
            return { seen, dto: await load() }
        }
        const archive = () => archiveCampaign(world.id, U.gm)
        const play = (entry: Entry) => happen(entry.id, entry.revision)
        it.each([
            { name: "arquivar logo depois da conferência de acesso", point: "access" as const, change: archive },
            { name: "jogar a cena logo depois da conferência de acesso", point: "access" as const, change: play },
            { name: "jogar a cena logo depois de ler que ela está aberta", point: "played" as const, change: play },
        ])("$name: nada é preenchido", async ({ point, change }) => {
            const { seen, dto } = await during(point, change)
            expect(dto).toMatchObject({ canEdit: false, generating: false, request: seen.request, suggestion: null })
            expect(dto.failure).toMatch(/mudou durante a geração/)
        })
        it.each([
            { name: "arquivar", write: (session: ClientSession) => CampaignModel.updateOne({ _id: world.id }, { status: "archived" }, { session }).exec() },
            { name: "mudar o roteiro", write: (session: ClientSession) => CampaignPlans.updateOne({ campaignId: world.id }, { $inc: { revision: 1 } }, { session }).exec() },
        ])("$name com a gravação em curso colide e só vale depois dela", async ({ write }) => {
            const before = await CampaignModel.findById(world.id).lean()
            const { dto } = await during("played", async () => {
                const session = await mongoose.startSession()
                session.startTransaction()
                // Uma tentativa só: `archiveCampaign` repetiria até a gravação terminar.
                await expect(write(session)).rejects.toMatchObject({ code: 112 })
                await session.abortTransaction()
                await session.endSession()
            })
            expect(dto).toMatchObject({ canEdit: true, failure: null, request: { description: good.description } })
            // Segurar a campanha não deixa rastro nem recarrega a mesa.
            expect(await CampaignModel.findById(world.id).lean()).toEqual(before)
            await archive()
            expect(await load()).toMatchObject({ canEdit: false, request: { description: good.description } })
        })
    })
    it.each([
        ["subida e rotina", () => recoverPlaces()],
        ["leitura", () => load()],
    ])("queda do servidor vira falha na %s, sem repetir a chamada", async (_name, resume) => {
        const seen = await save({ description: "Meu texto." }, await load())
        const job = { operation: op(), description: "", environment: "indoor" as const, until: Date.now() - 1 }
        for (const [sent, message] of [[true, /pode ter sido cobrada/], [false, /antes de ser enviada/]] as const) {
            await sceneDescriptions().updateOne({ _id: ROAD }, { $set: { job: { ...job, sent }, failure: null } })
            await resume()
            const doc = await sceneDescriptions().findOne({ _id: ROAD })
            expect(doc).toMatchObject({ job: null, revision: seen.revision, request: { description: "Meu texto." } })
            expect((await load()).failure).toMatch(message)
        }
        expect(ai.generate).not.toHaveBeenCalled()
    })
    it("não paga se a campanha for arquivada antes do envio", async () => {
        const paid = vi.fn()
        ai.generate.mockImplementation(async ({ dispatch }: StreamCall) => {
            await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
            await dispatch()
            paid()
            return { text: JSON.stringify(good) }
        })
        const dto = await generated()
        expect(paid).not.toHaveBeenCalled()
        expect(dto).toMatchObject({ canEdit: false, generating: false, suggestion: null })
        expect(dto.failure).toMatch(/acesso/)
    })
})

describe("acesso", () => {
    it("recusa jogador, outra campanha e simulação de usuário em toda chamada", async () => {
        const seen = await load()
        const calls = (options: object) => [api(`${ROAD}/description`, "GET", undefined, options), ...["save", "generate", "stop"].map((action) => api(`${ROAD}/description/${action}`, "POST", seen.request, { rev: 0, ...options }))]
        for (const res of await Promise.all(calls({ as: U.A }))) expect([403, 404]).toContain(res.status)
        for (const res of await Promise.all(calls({ campaign: world.other }).slice(0, 3))) expect(res.status).toBe(404)
        state.realUserId = U.admin
        for (const res of await Promise.all(calls({}))) expect(res.status).toBe(404)
        state.realUserId = undefined
        expect(await sceneDescriptions().countDocuments({})).toBe(0)
        expect(ai.generate).not.toHaveBeenCalled()
    })
    it("cena já jogada fica só para leitura", async () => {
        const entry = await addEntry({ kind: "event", title: "A praça caiu" })
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": SQUARE }, { $set: { "nodes.$.entryId": entry.id } })
        const seen = await load(SQUARE)
        await happen(entry.id, entry.revision)
        expect(await load(SQUARE)).toMatchObject({ canEdit: false })
        await save({ description: "x" }, seen, 409)
        await generate(seen, 409)
    })
    it("outra janela com revisão antiga recebe conflito; duas cenas não se misturam", async () => {
        const seen = await load()
        await save({ description: "Primeira." }, seen)
        await save({ description: "Segunda." }, seen, 409)
        expect((await load()).request.description).toBe("Primeira.")
        expect((await load(SQUARE)).request).toMatchObject({ name: "A praça", description: "" })
    })
    it("auditoria e avisos nunca levam o texto", async () => {
        await save({ description: "TEXTO-PRIVADO" }, await load())
        await generated()
        const seen = JSON.stringify([audit.mock.calls, publish.mock.calls])
        expect(seen).toContain("descrição-salvar")
        expect(seen).toContain("descrição-gerar")
        expect(seen).not.toMatch(/TEXTO-PRIVADO|colina/)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())

    it("a descrição gerada conta uma vez, e repetir o mesmo pedido não conta", async () => {
        const [seen, operation] = [await load(), op()]
        await generate(seen, 202, operation)
        await settleDescriptions()
        await generate(seen, 202, operation)
        await settleDescriptions()
        expect(results("scene.prepare")).toEqual({ ok: 1 })
        expect(preparation("requests_total")).toEqual({ "scene.prepare/one": 1 })
        expect(preparation("operation_duration_seconds_count", "scene.prepare")).toEqual({ "": 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`estrada|colina|${ROAD}|${world.id}|${operation}`))
    })

    it("a que falha é um erro só", async () => {
        ai.generate.mockRejectedValue(new Error("503"))
        await generated()
        expect(results("scene.prepare")).toEqual({ error: 1 })
        expect(Object.values(preparation("failures_total"))).toEqual([1])
    })

    it("a parada é cancelamento, e a resposta atrasada não conta", async () => {
        const gate = hold()
        await generate(await load())
        await gate.sent.promise
        const generation = (await load()).generation!
        await stop(generation)
        await stop(generation)
        gate.free.resolve()
        await settleDescriptions()
        expect(results("scene.prepare")).toEqual({ cancelled: 1 })
    })

    it("a interrompida por uma queda vira erro uma vez, sem inventar tempo", async () => {
        await generated()
        fresh()
        await sceneDescriptions().updateOne({ _id: ROAD }, { $set: { job: { operation: op(), description: "", environment: "outdoor", until: Date.now() - 1, sent: true } } })
        await recoverPlaces()
        await recoverPlaces()
        expect(results("scene.prepare")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "scene.prepare/internal": 1 })
        expect(preparation("operation_duration_seconds_count")).toEqual({})
    })
})
