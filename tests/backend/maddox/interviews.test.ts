import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import type { AiStreamEvent, AiStreamRequest } from "@/lib/ai/stream"
import type { MaddoxSettings } from "@/features/maddox/schemas"
import type { MaddoxInterviewStreamLine } from "@/features/maddox/interview-types"
import { fighterBuild, seedSheetCatalog, setInterviewBuild } from "./helpers/sheet-catalog"
import { nameMaddoxCharacter } from "../../helpers/maddox-character"

const recordAudit = vi.fn(async () => undefined)
const publishToChannels = vi.fn(async () => undefined)
const availability = { available: true, reason: null as string | null }
const state: { settings: MaddoxSettings | null } = { settings: null }

/** Respostas roteirizadas do provedor: cada chamada consome a próxima lista de eventos. */
const scripted: AiStreamEvent[][] = []
const streamCalls: AiStreamRequest[] = []
const generateAiText = vi.fn()
const askJevSystemOne = vi.fn()
const ensureMaddoxSession = vi.fn(async () => "ses_entrevista")
const releaseInterviewSession = vi.fn(async () => undefined)
const createBlankSheet = vi.fn()
const generateAndStoreDndImage = vi.fn()

vi.mock("@/lib/db", () => ({
    dbConnect: vi.fn(async () => undefined),
    recordAudit,
    AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels }))
vi.mock("@/features/maddox/server/settings", () => ({
    loadMaddoxSettings: vi.fn(async () => ({ settings: state.settings, isDefault: false, updatedAt: null })),
    maddoxAvailability: vi.fn(async () => ({ ...availability })),
}))
vi.mock("@/features/ai/server/settings", () => ({ availability: vi.fn(async () => ({ ...availability })) }))
// A entrevista usa o roteiro local, sem provisionar canais nem consultar memórias no Engramind.
vi.mock("@/features/engramind/server/campaign-channels", () => ({ provisionCampaignMemoryNetworkSafely: vi.fn(async () => true) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/lib/ai/stream", () => ({
    streamAi: vi.fn(async function* (request: AiStreamRequest) {
        streamCalls.push(request)
        for (const event of scripted.shift() ?? [{ type: "delta", text: "Olá!" }, { type: "done", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null }, durationMs: 1 }]) yield event
    }),
    generateAiText,
    prepareModel: vi.fn(async () => ({ model: {}, takeStepCost: () => null, dispose: async () => undefined })),
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
// Entrevista de personagem nos graus com ficha (Maddox 5): provedor direto usa o `streamText` com as ferramentas de
// atributos; aqui ele consome as mesmas respostas roteirizadas.
vi.mock("ai", () => ({
    dynamicTool: (def: unknown) => def,
    stepCountIs: (count: number) => count,
    streamText: (options: { instructions: string; messages: AiStreamRequest["messages"] }) => {
        streamCalls.push({ provider: "gemini", model: "gemini-pro", prompt: "", instructions: options.instructions, messages: options.messages })
        const events = scripted.shift() ?? [{ type: "delta", text: "Olá!" }]
        return {
            fullStream: (async function* () {
                for (const event of events) {
                    if (event.type === "delta") yield { type: "text-delta", text: event.text }
                    else if (event.type === "error") yield { type: "error", error: new Error(event.message) }
                }
                yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
            })(),
        }
    },
}))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/lib/ai/jev", () => ({ askJevSystemOne }))
vi.mock("@/features/maddox/server/opencode-sessions", () => ({ ensureMaddoxSession, releaseInterviewSession }))
vi.mock("@/features/character-sheets/api/character-sheets-service", () => ({ createBlankSheet }))
vi.mock("@/features/ai/server/image-generator", () => ({ generateAndStoreDndImage }))
const { searchCatalogEntities } = vi.hoisted(() => ({
    searchCatalogEntities: vi.fn(async ({ query, types }: { query: string; types?: string[] }) => ({
        items: [
            { id: "race-elfo", name: "Elfo", originalName: "Elf", type: "Raça" },
            { id: "monster-lyra", name: "Lyra", originalName: "Lyra", type: "Monstro" },
        ].filter((item) => item.name.toLowerCase() === query.toLowerCase() && (!types?.length || types.includes(item.type))),
        limit: 10,
        offset: 0,
    })),
}))
vi.mock("@/features/mcp/server/catalog-entity-service", () => ({ searchCatalogEntities }))

const { DEFAULT_MADDOX_SETTINGS } = await import("@/features/maddox/schemas")
const { MADDOX_PROPOSAL_MARKER, MADDOX_INTERVIEW_MESSAGES_MAX } = await import("@/features/maddox/constants")
const { MaddoxCampaignModel, MaddoxCampaignMemberModel, MaddoxCharacterModel, MaddoxInterviewModel, MaddoxInterviewScriptModel } = await import("@/features/maddox/models")
const { CharacterSheet } = await import("@/features/character-sheets/models/character-sheet")
const campaigns = await import("@/features/maddox/server/campaigns")
const interviews = await import("@/features/maddox/server/interviews")
const { completeInterview } = await import("@/features/maddox/server/interview-consolidation")
const portraits = await import("@/features/maddox/server/character-portrait")

let mongo: MongoMemoryServer
const ids = { owner: "", ana: "", stranger: "" }

const done: AiStreamEvent = { type: "done", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null }, durationMs: 1 }
const reply = (...texts: string[]): AiStreamEvent[] => [...texts.map((text): AiStreamEvent => ({ type: "delta", text })), done]
const proposalReply = () => reply("Síntese: um mundo sombrio. Confirma?\n[[MADDOX_PROPOSTA_", "DE_CONCLUSAO]]")

async function seedUser(username: string, name: string) {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection.collection("users").insertOne({ _id, username, name, email: `${username}@example.com`, status: "active", deleted: false, roles: [], createdAt: new Date(), updatedAt: new Date() })
    return String(_id)
}

async function run(turn: Awaited<ReturnType<typeof interviews.sendInterviewMessage>>) {
    const lines: MaddoxInterviewStreamLine[] = []
    await interviews.runTurn(turn, (line) => lines.push(line))
    return lines
}

async function startScenario(campaignId: string) {
    const { turn } = await interviews.startInterview(campaignId, "scenario", ids.owner)
    if (!turn) throw new Error("sem turno")
    return run(turn)
}

async function newCampaign(rigor: "narrativo" | "equilibrado" | "fiel-dnd" = "narrativo") {
    const campaign = await campaigns.createCampaign({ name: "Brumas de Valdrenn", rigor }, ids.owner)
    const { token } = await campaigns.getInviteLink(campaign.id, ids.owner)
    await campaigns.joinByInvite(token, ids.ana)
    return campaign.id
}

/** Cenário inteiro até a conclusão (a consolidação devolve o JSON pedido). */
/** Card de atributos já enviado (como se o jogador tivesse enviado pelo card). */
async function giveSubmittedCard(base: Record<string, number>) {
    await MaddoxInterviewModel.updateOne(
        { kind: "character" },
        { $push: { messages: { id: `card-${Date.now()}`, role: "maddox", content: "Card.", proposal: false, error: null, abilityScores: { status: "submitted", method: "standard", base, prefill: null, bonus: null, reason: null, submittedAt: new Date() }, createdAt: new Date() } } },
    )
    // A síntese continua sendo a última fala (o card entra antes dela).
    const doc = (await MaddoxInterviewModel.findOne({ kind: "character" }).lean())!
    const messages = [...doc.messages]
    const card = messages.pop()!
    messages.splice(messages.length - 1, 0, card)
    await MaddoxInterviewModel.updateOne({ _id: doc._id }, { $set: { messages } })
}

async function finishScenario(campaignId: string) {
    await startScenario(campaignId)
    scripted.push(proposalReply())
    await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Fantasia sombria." }, ids.owner))
    generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo: "Aethra", canone: "", contexto: "Era das brumas", regras: "", tom: "Sombrio" }, openingSituation: "Numa taverna.", campaignName: null }) })
    await completeInterview(campaignId, "scenario", ids.owner)
}

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_interviews_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init(), MaddoxInterviewModel.init(), MaddoxInterviewScriptModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
})

beforeEach(async () => {
    await mongoose.connection.db!.dropDatabase()
    await Promise.all([MaddoxInterviewModel.init(), MaddoxCampaignMemberModel.init(), MaddoxInterviewScriptModel.init()])
    ids.owner = await seedUser("mestre", "Marina Dona")
    ids.ana = await seedUser("ana", "Ana Jogadora")
    ids.stranger = await seedUser("estranho", "Estranho")
    availability.available = true
    availability.reason = null
    state.settings = { ...DEFAULT_MADDOX_SETTINGS, enabled: true, main: { ...DEFAULT_MADDOX_SETTINGS.main, provider: "gemini", model: "gemini-pro" } }
    scripted.length = 0
    streamCalls.length = 0
    for (const fn of [recordAudit, publishToChannels, generateAiText, askJevSystemOne, ensureMaddoxSession, releaseInterviewSession, createBlankSheet]) fn.mockClear()
    generateAndStoreDndImage.mockReset()
    generateAndStoreDndImage.mockResolvedValue({ key: "maddox/retrato.png", url: "/api/upload?key=maddox/retrato.png", mimeType: "image/png" })
    generateAiText.mockReset()
    askJevSystemOne.mockReset()
    createBlankSheet.mockReset()
    createBlankSheet.mockImplementation(async (userId: string, username: string, name: string) => (await CharacterSheet.create({ userId, username, name, slug: `${username}/${name.toLowerCase()}` })).toObject())
})

// O retrato do personagem (DND-31) é gerado em segundo plano: nenhum teste termina com uma geração viva.
afterEach(async () => {
    await portraits.waitForCharacterPortraits()
})

describe("entrevista de cenário — início", () => {
    it("o dono começa: grava a versão do roteiro, a campanha fica 'Em entrevista', o rigor trava e a abertura é gravada", async () => {
        await MaddoxInterviewScriptModel.create({ kind: "scenario", version: 1, guide: "Guia do teste", topics: [{ id: "t2", text: "Segundo tópico", active: true }, { id: "t1", text: "Primeiro tópico", active: true }], notes: "", createdBy: ids.owner })
        const campaignId = await newCampaign()
        scripted.push(reply("Saudações, sou Maddox. ", "Que universo você imagina?"))
        const lines = await startScenario(campaignId)

        expect(lines.filter((line) => line.type === "delta").map((line) => (line as { text: string }).text).join("")).toBe("Saudações, sou Maddox. Que universo você imagina?")
        const last = lines[lines.length - 1]!
        expect(last.type).toBe("done")
        const stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored).toMatchObject({ kind: "scenario", scriptVersion: 1, status: "in-progress", generating: null })
        expect(stored!.messages).toHaveLength(1)
        expect(stored!.messages[0]).toMatchObject({ role: "maddox", content: "Saudações, sou Maddox. Que universo você imagina?", proposal: false })
        const campaign = await MaddoxCampaignModel.findById(campaignId).lean()
        expect(campaign).toMatchObject({ status: "interview", scenarioInterview: { status: "in-progress" }, scriptVersions: { scenario: 1 } })
        // As perguntas e a ordem vêm do roteiro gravado.
        expect(streamCalls[0]!.instructions).toContain("1. Segundo tópico\n2. Primeiro tópico")
        expect(streamCalls[0]!.messages?.[0]).toMatchObject({ role: "user" })
        expect(streamCalls[0]!.consumption).toEqual({ origin: "maddox-interview", subject: campaignId })
        await expect(campaigns.updateCampaign(campaignId, { rigor: "fiel-dnd" }, ids.owner)).rejects.toMatchObject({ status: 409, code: "RIGOR_LOCKED" })
        expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ entidade: "CampanhaMaddox", depois: expect.objectContaining({ interview: "cenário iniciado", scriptVersion: 1 }) }))
    })

    it("começar de novo é idempotente: não gera outra abertura", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        const again = await interviews.startInterview(campaignId, "scenario", ids.owner)
        expect(again.turn).toBeNull()
        expect(again.interview.messages).toHaveLength(1)
        expect(streamCalls).toHaveLength(1)
    })

    it("jogador não faz a entrevista de cenário (403) e quem não participa recebe 404", async () => {
        const campaignId = await newCampaign()
        await expect(interviews.startInterview(campaignId, "scenario", ids.ana)).rejects.toMatchObject({ status: 403 })
        await expect(interviews.startInterview(campaignId, "scenario", ids.stranger)).rejects.toMatchObject({ status: 404 })
        await expect(interviews.getInterview(campaignId, "scenario", ids.stranger)).rejects.toMatchObject({ status: 404 })
    })

    it("com o Agente Maddox indisponível responde 409 e não cria nada", async () => {
        const campaignId = await newCampaign()
        availability.available = false
        availability.reason = 'O "Agente Maddox" está desativado.'
        await expect(interviews.startInterview(campaignId, "scenario", ids.owner)).rejects.toMatchObject({ status: 409, code: "MADDOX_UNAVAILABLE" })
        expect(await MaddoxInterviewModel.countDocuments()).toBe(0)
        expect((await MaddoxCampaignModel.findById(campaignId).lean())!.status).toBe("lobby")
    })

    it("campanha encerrada não aceita entrevista (409)", async () => {
        const campaignId = await newCampaign()
        await MaddoxCampaignModel.updateOne({ _id: campaignId }, { $set: { status: "ended" } })
        await expect(interviews.startInterview(campaignId, "scenario", ids.owner)).rejects.toMatchObject({ status: 409, code: "CAMPAIGN_CLOSED" })
    })
})

describe("entrevista de cenário — conversa", () => {
    it("o marcador partido entre deltas não chega ao stream; vira proposta; uma nova resposta desfaz a proposta", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        const lines = await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Fantasia sombria." }, ids.owner))
        expect(lines[0]).toMatchObject({ type: "user", message: { role: "user", content: "Fantasia sombria." } })
        const streamed = lines.filter((line) => line.type === "delta").map((line) => (line as { text: string }).text).join("")
        expect(streamed).not.toContain("[[")
        expect(streamed).not.toContain(MADDOX_PROPOSAL_MARKER)
        let stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored!.status).toBe("proposed")
        expect(stored!.messages.at(-1)).toMatchObject({ role: "maddox", proposal: true, content: "Síntese: um mundo sombrio. Confirma?" })
        expect((await MaddoxCampaignModel.findById(campaignId).lean())!.scenarioInterview.status).toBe("proposed")

        scripted.push(reply("Ajustado. Mais algo?"))
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Troque o tom para épico." }, ids.owner))
        stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored!.status).toBe("in-progress")
        expect(stored!.messages.filter((message) => message.proposal)).toHaveLength(0)
        expect((await MaddoxCampaignModel.findById(campaignId).lean())!.scenarioInterview.status).toBe("in-progress")
        // Provedores sem sessão recebem o histórico gravado.
        expect(streamCalls.at(-1)!.messages!.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant", "user"])
    })

    it("uma geração por vez: com a trava ocupada responde 409; trava vencida é retomada", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        const turn = await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Primeira" }, ids.owner)
        await expect(interviews.sendInterviewMessage(campaignId, "scenario", { content: "Segunda" }, ids.owner)).rejects.toMatchObject({ status: 409, code: "INTERVIEW_BUSY" })
        await run(turn)
        await MaddoxInterviewModel.updateOne({ campaignId }, { $set: { generating: { token: "antigo", startedAt: new Date(Date.now() - 10 * 60_000) } } })
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Depois da queda" }, ids.owner))
        expect((await MaddoxInterviewModel.findOne({ campaignId }).lean())!.generating).toBeNull()
    })

    it("falha do provedor grava a mensagem com erro; 'Tentar de novo' gera outra vez", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push([{ type: "error", message: "Provedor inacessível" }])
        const lines = await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Olá" }, ids.owner))
        expect(lines.at(-1)).toMatchObject({ type: "error", message: "Provedor inacessível" })
        let stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored!.messages.at(-1)).toMatchObject({ role: "maddox", error: "Provedor inacessível" })
        expect(stored!.generating).toBeNull()

        scripted.push(reply("Agora sim."))
        await run(await interviews.retryInterviewTurn(campaignId, "scenario", ids.owner))
        stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored!.messages.map((message) => message.content)).toEqual(["Olá!", "Olá", "Agora sim."])
        await expect(interviews.retryInterviewTurn(campaignId, "scenario", ids.owner)).rejects.toMatchObject({ status: 409, code: "NOTHING_TO_RETRY" })
        expect((await MaddoxInterviewModel.findOne({ campaignId }).lean())!.generating).toBeNull()
    })

    it("entrevistador indisponível ao enviar: 409 e a conversa (e a proposta) ficam intactas", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        const before = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        availability.available = false
        availability.reason = 'O "Agente Maddox" está desativado.'
        await expect(interviews.sendInterviewMessage(campaignId, "scenario", { content: "Ajuste" }, ids.owner)).rejects.toMatchObject({ status: 409, code: "MADDOX_UNAVAILABLE" })
        const after = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(after!.messages).toEqual(before!.messages)
        expect(after).toMatchObject({ status: "proposed", generating: null })
        expect((await MaddoxCampaignModel.findById(campaignId).lean())!.scenarioInterview.status).toBe("proposed")
    })

    it("falha da sessão do OpenCode ao enviar também não deixa mensagem órfã", async () => {
        state.settings = { ...state.settings!, interviewer: { provider: "opencode", model: "anthropic/claude", agent: null, variant: null } }
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        ensureMaddoxSession.mockRejectedValueOnce(new Error("OpenCode fora do ar"))
        await expect(interviews.sendInterviewMessage(campaignId, "scenario", { content: "Olá" }, ids.owner)).rejects.toThrow("OpenCode fora do ar")
        const stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored!.messages.map((message) => message.role)).toEqual(["maddox"])
        expect(stored!.generating).toBeNull()
    })

    it("limite de mensagens: 409 pedindo para concluir", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        const filler = Array.from({ length: MADDOX_INTERVIEW_MESSAGES_MAX }, (_, index) => ({ id: `m${index}`, role: "user", content: "x", proposal: false, error: null, createdAt: new Date() }))
        await MaddoxInterviewModel.updateOne({ campaignId }, { $set: { messages: filler } })
        await expect(interviews.sendInterviewMessage(campaignId, "scenario", { content: "mais" }, ids.owner)).rejects.toMatchObject({ status: 409, code: "INTERVIEW_TOO_LONG" })
    })

    it("JEV ligado: a resposta 'sim' acrescenta a orientação de propor a síntese; falha do JEV é ignorada; desligado não chama", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Sem JEV" }, ids.owner))
        expect(askJevSystemOne).not.toHaveBeenCalled()

        state.settings = { ...state.settings!, jev: { ...state.settings!.jev, "interview-complete": true } }
        askJevSystemOne.mockResolvedValueOnce({ answers: { ready: { type: "noul", noul: 0.9 } } })
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Já defini tudo" }, ids.owner))
        expect(askJevSystemOne).toHaveBeenCalledWith(expect.objectContaining({ model: "jev-latest", questions: expect.objectContaining({ ready: expect.objectContaining({ type: "noul" }) }) }))
        expect(streamCalls.at(-1)!.instructions).toContain("apresente agora a síntese")

        askJevSystemOne.mockRejectedValueOnce(new Error("JEV fora do ar"))
        const lines = await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "E agora?" }, ids.owner))
        expect(lines.at(-1)!.type).toBe("done")
        expect(streamCalls.at(-1)!.instructions).not.toContain("apresente agora a síntese")
    })

    it("OpenCode: usa a sessão gerenciada da entrevista com o agente do entrevistador", async () => {
        state.settings = { ...state.settings!, interviewer: { provider: "opencode", model: "anthropic/claude", agent: "maddox", variant: "high" } }
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        // O modelo e a variante do entrevistador vão para a sessão (estado da sessão no OpenCode 2).
        expect(ensureMaddoxSession).toHaveBeenCalledWith(expect.objectContaining({ campaignId, purpose: "scenario-interview", agent: "maddox", model: "anthropic/claude", variant: "high" }))
        expect(streamCalls[0]).toMatchObject({ provider: "opencode", model: "anthropic/claude", opencodeSessionId: "ses_entrevista", temperature: null })
    })

    it("modelo por rigor (DND-32): em \"Mesmo do Maddox\" herda o bloco do narrador do rigor da campanha; o bloco do entrevistador vence", async () => {
        const narratorBlock = { rigor: "narrativo" as const, provider: "opencode" as const, model: "anthropic/narrador", agent: "maddox", variant: null }
        state.settings = { ...state.settings!, rigorModels: { main: [narratorBlock], interviewer: [], opexCharacter: [] } }
        const first = await newCampaign()
        await startScenario(first)
        expect(streamCalls.at(-1)).toMatchObject({ provider: "opencode", model: "anthropic/narrador" })
        // Outro rigor sem bloco: o padrão do Maddox.
        const other = await newCampaign("equilibrado")
        await startScenario(other)
        expect(streamCalls.at(-1)).toMatchObject({ provider: "gemini", model: "gemini-pro" })

        state.settings = { ...state.settings!, rigorModels: { main: [narratorBlock], interviewer: [{ ...narratorBlock, model: "anthropic/entrevistador", agent: null, variant: "high" }], opexCharacter: [] } }
        const second = await newCampaign()
        await startScenario(second)
        expect(ensureMaddoxSession).toHaveBeenLastCalledWith(expect.objectContaining({ campaignId: second, purpose: "scenario-interview", model: "anthropic/entrevistador", variant: "high" }))
        expect(streamCalls.at(-1)).toMatchObject({ provider: "opencode", model: "anthropic/entrevistador", temperature: null })
    })
})

describe("menções do catálogo", () => {
    it("a citação {{Tipo:Nome}} é gravada como menção; negrito não consulta; o stream nunca mostra {{ e o histórico volta com a marcação", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        searchCatalogEntities.mockClear()
        scripted.push(reply("Que tal um {", "{Raça:El", "fo}} vindo de **Aethra**?"))
        const lines = await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Sugira algo" }, ids.owner))
        const deltas = lines.filter((line): line is Extract<MaddoxInterviewStreamLine, { type: "delta" }> => line.type === "delta").map((line) => line.text)
        expect(deltas.join("")).toBe("Que tal um **Elfo** vindo de **Aethra**?")
        for (const delta of deltas) expect(delta).not.toMatch(/[{}]/)
        const final = lines.at(-1) as Extract<MaddoxInterviewStreamLine, { type: "done" }>
        expect(final.message.content).toBe("Que tal um [Elfo](#mention:Ra%C3%A7a:race-elfo) vindo de **Aethra**?")
        const stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored!.messages.at(-1)!.content).toContain("(#mention:Ra%C3%A7a:race-elfo)")
        expect(searchCatalogEntities).toHaveBeenCalledTimes(1)
        expect(searchCatalogEntities).toHaveBeenCalledWith(expect.objectContaining({ query: "Elfo", types: ["Raça"] }))

        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Gostei" }, ids.owner))
        const history = streamCalls.at(-1)!.messages!.map((message) => (typeof message.content === "string" ? message.content : "")).join("\n")
        expect(history).toContain("Que tal um {{Raça:Elfo}} vindo de **Aethra**?")
        expect(history).not.toContain("#mention:")
        expect(streamCalls.at(-1)!.instructions).toContain("{{Tipo:Nome oficial em português}}")
    })

    it("DND-80: o usuário final é o entrevistado (o dono no cenário, o membro no personagem)", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        const scenario = streamCalls.find((call) => (call as { endUser?: string }).endUser === ids.owner)
        expect(scenario).toBeDefined()
        scripted.push(reply("Olá! Como se chama o seu personagem?"))
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        expect((streamCalls.at(-1) as { endUser?: string }).endUser).toBe(ids.ana)
    })

    it("personagem com o mesmo nome de um monstro do catálogo nunca vira menção (caso da prévia)", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        scripted.push(reply("Olá! Como se chama o seu personagem?"))
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        await nameMaddoxCharacter(campaignId, ids.ana, "Lyra Ventobravo")
        scripted.push(reply("Olá! Vamos criar a {{Monstro:Lyra}}. Como a **Lyra** é por fora?"))
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Lyra Ventobravo." }, ids.ana))
        const stored = await MaddoxInterviewModel.findOne({ campaignId, kind: "character" }).lean()
        expect(stored!.messages.at(-1)!.content).toBe("Olá! Vamos criar a **Lyra**. Como a **Lyra** é por fora?")
        expect(stored!.messages.at(-1)!.content).not.toContain("#mention:")
    })

    it("a consolidação liga as citações no cenário e protege os nomes da campanha", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo: "Terra do povo {{Raça:Elfo}} e do vale **Valdrenn**" }, openingSituation: "Um {{Raça:Elfo}} chega a {{Monstro:Valdrenn}}." }) })
        const detail = await completeInterview(campaignId, "scenario", ids.owner)
        expect(detail.setting).toContain("povo [Elfo](#mention:Ra%C3%A7a:race-elfo)")
        expect(detail.openingSituation).toBe("Um [Elfo](#mention:Ra%C3%A7a:race-elfo) chega a **Valdrenn**.")
        expect(detail.setting).not.toContain("{{")
    })
})

describe("conclusão do cenário", () => {
    it("sela a proposta antes da queda e recusa uma edição atrasada mesmo após expirar a trava", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Aceito." }, ids.owner))
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo: "Ravena" }, openingSituation: "Falta água.", preference: "tom" }) })
        const service = await import("@/features/maddox/server/plan/service")
        const stop = vi.spyOn(service, "confirmPending").mockRejectedValueOnce(new Error("queda"))
        await expect(completeInterview(campaignId, "scenario", ids.owner)).rejects.toThrow("queda")
        stop.mockRestore()
        await MaddoxInterviewModel.updateOne({ campaignId }, { $set: { generating: { token: "antigo", startedAt: new Date(0) } } })
        await expect(interviews.sendInterviewMessage(campaignId, "scenario", { content: "Ajuste" }, ids.owner)).rejects.toMatchObject({ code: "INTERVIEW_DONE" })
        await Promise.all([service.recoverPlans(campaignId), service.recoverPlans(campaignId)])
        const detail = await completeInterview(campaignId, "scenario", ids.owner)
        expect(detail.openingSituation).toBe("Falta água.")
        expect(detail.preparation?.state).toBe("awaiting-preference")
        expect(await mongoose.connection.collection("maddox_plan_runs").countDocuments({ campaignId })).toBe(1)
        expect(generateAiText).toHaveBeenCalledTimes(1)
    })
    it("antes da síntese responde 409; ao confirmar grava o cenário, volta ao lobby, renomeia e libera a sessão", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        await expect(completeInterview(campaignId, "scenario", ids.owner)).rejects.toMatchObject({ status: 409, code: "NO_PROPOSAL" })
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        generateAiText.mockResolvedValueOnce({ text: "```json\n" + JSON.stringify({ setting: { universo: "Aethra", canone: "Original", contexto: "Era das brumas", regras: "Magia rara", tom: "Sombrio" }, openingSituation: "Numa taverna de Valdrenn.", campaignName: "Crônicas de Aethra" }) + "\n```" })

        const detail = await completeInterview(campaignId, "scenario", ids.owner)
        expect(detail).toMatchObject({ status: "lobby", scenarioStatus: "done", name: "Crônicas de Aethra", openingSituation: "Numa taverna de Valdrenn.", rigorLocked: true })
        expect(detail.setting).toContain("## Universo e referências\nAethra")
        const stored = await MaddoxInterviewModel.findOne({ campaignId }).lean()
        expect(stored).toMatchObject({ status: "done", generating: null })
        expect(stored!.completedAt).toBeInstanceOf(Date)
        expect(releaseInterviewSession).toHaveBeenCalledWith(campaignId, "scenario-interview", expect.any(String))
        expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ interview: "cenário concluído", name: "Crônicas de Aethra" }) }))
        const again = await completeInterview(campaignId, "scenario", ids.owner)
        expect(again.preparation?.revision).toBe(detail.preparation?.revision)
        expect(again.preparation?.ready).toBe(false)
        expect(generateAiText).toHaveBeenCalledTimes(1)
        await expect(interviews.sendInterviewMessage(campaignId, "scenario", { content: "mais" }, ids.owner)).rejects.toMatchObject({ status: 409, code: "INTERVIEW_DONE" })
        await expect(campaigns.updateCampaign(campaignId, { rigor: "fiel-dnd" }, ids.owner)).rejects.toMatchObject({ code: "RIGOR_LOCKED" })
    })

    it("campos longos do modelo não invalidam a consolidação: o texto é gravado inteiro", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        const universo = "Aethra ".repeat(1500).trim()
        const opening = "Numa taverna. ".repeat(600).trim()
        expect(universo.length).toBeGreaterThan(6000)
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo }, openingSituation: opening }) })
        const detail = await completeInterview(campaignId, "scenario", ids.owner)
        expect(detail.setting).toContain(`## Universo e referências\n${universo}\n`)
        expect(detail.openingSituation).toBe(opening)
    })

    it("depois de pegar a trava revalida a proposta: ajuste enviado por outra aba = 409 NO_PROPOSAL e nada é gravado", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        // Simula a outra aba: entre a leitura e a trava, a proposta foi desfeita.
        const original = MaddoxInterviewModel.findOneAndUpdate.bind(MaddoxInterviewModel)
        const spy = vi.spyOn(MaddoxInterviewModel, "findOneAndUpdate").mockImplementationOnce(((filter: unknown, update: unknown, options: unknown) => {
            return {
                lean: async () => {
                    await MaddoxInterviewModel.updateOne({ campaignId }, { $set: { status: "in-progress" } })
                    return original(filter as never, update as never, options as never).lean()
                },
            }
        }) as never)
        await expect(completeInterview(campaignId, "scenario", ids.owner)).rejects.toMatchObject({ status: 409, code: "NO_PROPOSAL" })
        spy.mockRestore()
        expect(generateAiText).not.toHaveBeenCalled()
        expect((await MaddoxInterviewModel.findOne({ campaignId }).lean())).toMatchObject({ status: "in-progress", generating: null })
        expect((await MaddoxCampaignModel.findById(campaignId).lean())!.setting).toBe("")
    })

    it("falha ao aplicar o cenário mantém a síntese aceita; confirmar de novo conclui sem nova geração", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        const json = JSON.stringify({ setting: { universo: "Aethra" }, openingSituation: "Início." })
        generateAiText.mockResolvedValue({ text: json })
        const spy = vi.spyOn(MaddoxCampaignModel, "updateOne").mockRejectedValueOnce(new Error("Mongo caiu") as never)
        await expect(completeInterview(campaignId, "scenario", ids.owner)).rejects.toThrow("Mongo caiu")
        spy.mockRestore()
        expect(await MaddoxInterviewModel.findOne({ campaignId }).lean()).toMatchObject({ status: "done", generating: null, scenarioCommit: { fields: { openingSituation: "Início." } } })
        const detail = await completeInterview(campaignId, "scenario", ids.owner)
        expect(generateAiText).toHaveBeenCalledTimes(1)
        expect(detail.scenarioStatus).toBe("done")
        expect((await MaddoxInterviewModel.findOne({ campaignId }).lean())!.status).toBe("done")
    })

    it("JSON inválido duas vezes: 502 sem gravar nada e a trava liberada; inválido uma vez: tenta de novo", async () => {
        const campaignId = await newCampaign()
        await startScenario(campaignId)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "scenario", { content: "Pode ser." }, ids.owner))
        generateAiText.mockResolvedValueOnce({ text: "não é json" }).mockResolvedValueOnce({ text: '{"setting": 3}' })
        await expect(completeInterview(campaignId, "scenario", ids.owner)).rejects.toMatchObject({ status: 502, code: "CONSOLIDATION_FAILED" })
        expect((await MaddoxCampaignModel.findById(campaignId).lean())).toMatchObject({ setting: "", status: "interview" })
        expect((await MaddoxInterviewModel.findOne({ campaignId }).lean())).toMatchObject({ status: "proposed", generating: null })

        generateAiText.mockResolvedValueOnce({ text: "lixo" }).mockResolvedValueOnce({ text: JSON.stringify({ setting: { universo: "Aethra" }, openingSituation: "Início." }) })
        const detail = await completeInterview(campaignId, "scenario", ids.owner)
        expect(detail.scenarioStatus).toBe("done")
        expect(detail.name).toBe("Brumas de Valdrenn")
    })
})

describe("entrevista de personagem", () => {
    it("antes do cenário: 409 SCENARIO_PENDING sem criar personagem; sem entrevista começada, responder dá 409 CHARACTER_DRAFT_REQUIRED", async () => {
        const campaignId = await newCampaign()
        await expect(interviews.startInterview(campaignId, "character", ids.ana)).rejects.toMatchObject({ status: 409, code: "SCENARIO_PENDING" })
        expect(await MaddoxCharacterModel.countDocuments({ campaignId })).toBe(0)
        await finishScenario(campaignId)
        await expect(interviews.sendInterviewMessage(campaignId, "character", { content: "Oi" }, ids.ana)).rejects.toMatchObject({ status: 409, code: "CHARACTER_DRAFT_REQUIRED" })
    })

    it("criar personagem = começar a entrevista: o personagem nasce sem nome e sem retrato, ligado ao membro, e o Maddox pergunta o nome", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        const character = await MaddoxCharacterModel.findOne({ campaignId, userId: ids.ana }).lean()
        expect(character).toMatchObject({ name: "", portraitUrl: null, interview: { status: "in-progress" } })
        const member = await MaddoxCampaignMemberModel.findOne({ campaignId, userId: ids.ana }).lean()
        expect(String(member!.characterId)).toBe(String(character!._id))
        const interview = await MaddoxInterviewModel.findOne({ campaignId, kind: "character" }).lean()
        expect(String(interview!.characterId)).toBe(String(character!._id))
        expect(streamCalls.at(-1)!.instructions).toContain("## Nome do personagem")
        expect(streamCalls.at(-1)!.instructions).toContain('Personagem do jogador: "a definir"')
        const detail = await campaigns.getCampaignDetail(campaignId, ids.ana)
        expect(detail.myCharacter).toMatchObject({ name: "", portraitUrl: null, portraitStatus: null, interviewStatus: "in-progress" })
        expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ acao: "CRIAR", depois: { character: "criado pela entrevista" } }))
    })

    it("personagem de outro jogador ainda sem nome não entra em 'Outros personagens da mesa'; com nome, entra", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.owner)).turn!)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        expect(streamCalls.at(-1)!.instructions).not.toContain("## Outros personagens da mesa")
        expect(streamCalls.at(-1)!.instructions).not.toMatch(/^- $/m)

        await nameMaddoxCharacter(campaignId, ids.owner, "Kael")
        scripted.push(reply("E a sua origem?"))
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Uma ladra." }, ids.ana))
        expect(streamCalls.at(-1)!.instructions).toContain("## Outros personagens da mesa\n- Kael")
    })

    it("duas abas começando ao mesmo tempo criam um único personagem", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        const results = await Promise.allSettled([interviews.startInterview(campaignId, "character", ids.ana), interviews.startInterview(campaignId, "character", ids.ana)])
        for (const result of results) if (result.status === "fulfilled" && result.value.turn) await run(result.value.turn).catch(() => undefined)
        expect(await MaddoxCharacterModel.countDocuments({ campaignId, userId: ids.ana })).toBe(1)
        const member = await MaddoxCampaignMemberModel.findOne({ campaignId, userId: ids.ana }).lean()
        expect(String(member!.characterId)).toBe(String((await MaddoxCharacterModel.findOne({ campaignId, userId: ids.ana }).lean())!._id))
    })

    it("Maddox indisponível: começar a entrevista não cria personagem", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        availability.available = false
        availability.reason = "Sem modelo"
        await expect(interviews.startInterview(campaignId, "character", ids.ana)).rejects.toMatchObject({ status: 409 })
        expect(await MaddoxCharacterModel.countDocuments({ campaignId })).toBe(0)
    })

    it("rigor narrativo: gera só o perfil narrativo, sem ficha, e o jogador fica pronto para jogar", async () => {
        const campaignId = await newCampaign("narrativo")
        await finishScenario(campaignId)
        await expect(campaigns.assertMemberCanPlay(campaignId, ids.ana)).rejects.toMatchObject({ status: 409, code: "INTERVIEW_REQUIRED" })

        const { turn } = await interviews.startInterview(campaignId, "character", ids.ana)
        await run(turn!)
        expect(streamCalls.at(-1)!.instructions).toContain("Aethra")
        let character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        expect(character!.interview).toMatchObject({ status: "in-progress", scriptVersion: 0 })
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Uma ladra élfica." }, ids.ana))
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: "Lyra Ventobravo", profile: { identidade: "Elfa ladra", origem: "Órfã do porto" }, sheet: null }) })

        const detail = await completeInterview(campaignId, "character", ids.ana)
        const me = detail.members.find((member) => member.userId === ids.ana)!
        expect(me.ready).toBe(true)
        expect(me.character).toMatchObject({ name: "Lyra Ventobravo", interviewStatus: "done", sheetSlug: null })
        expect(me.character!.profile).toMatchObject({ identidade: "Elfa ladra", origem: "Órfã do porto", condicao: "a definir durante a história" })
        character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        expect(character!.sheetId).toBeNull()
        expect(createBlankSheet).not.toHaveBeenCalled()
        expect(releaseInterviewSession).toHaveBeenLastCalledWith(campaignId, "character-interview", expect.any(String))
        await expect(campaigns.assertMemberCanPlay(campaignId, ids.ana)).resolves.toBeUndefined()
        expect((await MaddoxCampaignModel.findById(campaignId).lean())!.scriptVersions.character).toBe(0)

        // DND-31: o retrato é pedido com a conclusão e gerado uma única vez em segundo plano.
        expect(["pending", "generating", "done"]).toContain(me.character!.portraitStatus)
        await portraits.waitForCharacterPortraits()
        expect(generateAndStoreDndImage).toHaveBeenCalledTimes(1)
        const request = generateAndStoreDndImage.mock.calls[0]![0] as { prompt: string; preferredAspectRatio: string; consumptionOrigin: string; storageKey: string }
        expect(request).toMatchObject({ preferredAspectRatio: "1:1", consumptionOrigin: "maddox-character-portrait" })
        expect(request.storageKey).toContain(`maddox/campaigns/${campaignId}/characters/`)
        expect(request.prompt).toContain('"Lyra Ventobravo"')
        expect(request.prompt).toContain("Elfa ladra")
        expect(request.prompt).not.toContain("a definir durante a história")
        character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        expect(character).toMatchObject({ portraitUrl: "/api/upload?key=maddox/retrato.png", portrait: { status: "done", error: null } })
        const after = await campaigns.getCampaignDetail(campaignId, ids.owner)
        expect(after.members.find((member) => member.userId === ids.ana)!.character).toMatchObject({ portraitUrl: "/api/upload?key=maddox/retrato.png", portraitStatus: "done" })
        expect(publishToChannels).toHaveBeenCalledWith(expect.arrayContaining([`private-maddox-u-${ids.ana}`]), "maddox.campaign.changed", expect.anything())
        // Concluída não reabre: confirmar de novo não gera outra imagem.
        await expect(completeInterview(campaignId, "character", ids.ana)).rejects.toMatchObject({ code: "INTERVIEW_DONE" })
        await portraits.waitForCharacterPortraits()
        expect(generateAndStoreDndImage).toHaveBeenCalledTimes(1)
    })

    it("rigor equilibrado: a ficha sai das escolhas gravadas e do card (menções do catálogo), nunca do texto da IA", async () => {
        const cat = await seedSheetCatalog()
        const campaignId = await newCampaign("equilibrado")
        await finishScenario(campaignId)
        const { turn } = await interviews.startInterview(campaignId, "character", ids.ana)
        await run(turn!)
        // Personagem do fluxo antigo (nome e retrato enviados antes da entrevista).
        await nameMaddoxCharacter(campaignId, ids.ana, "Lyra", "/uploads/lyra.png")
        expect(streamCalls.at(-1)!.instructions).toContain("ficha do D&D")
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Humana guerreira." }, ids.ana))
        await giveSubmittedCard({ strength: 15, dexterity: 13, constitution: 14, intelligence: 8, wisdom: 12, charisma: 10 })
        await setInterviewBuild({}, fighterBuild(cat))
        generateAiText.mockResolvedValueOnce({
            text: JSON.stringify({
                name: null,
                profile: { identidade: "Humana" },
                sheet: { race: "{{Raça:Elfo}}", class: "Ladino", appearance: "Alta, com uma {{Item:Espada longa}} nas costas.", history: "Cresceu no porto.\n\nVirou **soldada**.", age: "{{Raça:Humano}} de 30 anos", attributes: { strength: 8, dexterity: 17, constitution: 12, intelligence: 13, wisdom: 10, charisma: 99 } },
            }),
        })
        const detail = await completeInterview(campaignId, "character", ids.ana)
        expect(createBlankSheet).toHaveBeenCalledWith(ids.ana, "ana", "Lyra")
        const character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        const sheet = await CharacterSheet.findById(character!.sheetId).lean()
        expect(sheet).toMatchObject({ name: "Lyra", level: 1, strength: 15, dexterity: 13, constitution: 14, age: "Humano de 30 anos", history: "<p>Cresceu no porto.</p><p>Virou <strong>soldada</strong>.</p>" })
        expect(sheet!.race).toContain('data-entity-type="Raça"')
        expect(sheet!.race).toContain(">Humano</span>")
        expect(String(sheet!.raceRef)).toBe(String(cat.race))
        expect(sheet!.appearance).toContain("Espada longa")
        expect(JSON.stringify(sheet)).not.toContain("{{")
        expect(detail.members.find((member) => member.userId === ids.ana)!.character!.sheetSlug).toBe("ana/lyra")
        expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ sheet: "ficha criada" }) }))

        // O retrato gerado substitui o enviado no fluxo antigo, no personagem e na foto da ficha; a raça vai ao pedido.
        await portraits.waitForCharacterPortraits()
        expect((generateAndStoreDndImage.mock.calls[0]![0] as { prompt: string }).prompt).toContain("Raça:")
        expect((await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean())!.portraitUrl).toBe("/api/upload?key=maddox/retrato.png")
        expect((await CharacterSheet.findById(character!.sheetId).lean())!.photo).toBe("/api/upload?key=maddox/retrato.png")
    })

    it("rigor equilibrado sem as escolhas da ficha: concluir responde 409 com o que falta, sem consolidar", async () => {
        const campaignId = await newCampaign("equilibrado")
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        await nameMaddoxCharacter(campaignId, ids.ana, "Lyra")
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Pronto." }, ids.ana))
        const consolidations = generateAiText.mock.calls.length
        await expect(completeInterview(campaignId, "character", ids.ana)).rejects.toMatchObject({ status: 409, code: "CHARACTER_BUILD_INCOMPLETE", message: "Faltam escolhas na ficha: nível inicial; raça; classe; origem; equipamento inicial; idiomas. Peça ao Maddox para concluir antes de confirmar." })
        expect(generateAiText.mock.calls.length).toBe(consolidations)
        expect((await MaddoxInterviewModel.findOne({ campaignId, kind: "character" }).lean())!.generating).toBeNull()
    })

    it("campos longos da ficha (idade, peso, olhos) são gravados inteiros; nome longo é cortado no limite", async () => {
        const cat = await seedSheetCatalog()
        const campaignId = await newCampaign("equilibrado")
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Pronto." }, ids.ana))
        await giveSubmittedCard({ strength: 15, dexterity: 14, constitution: 13, intelligence: 12, wisdom: 10, charisma: 8 })
        await setInterviewBuild({}, fighterBuild(cat))
        const weight = "aproximadamente 85 kg, constituição robusta"
        const eyes = "castanhos escuros com reflexos dourados ao sol"
        const age = "por volta de cento e vinte anos, jovem para uma elfa ".repeat(10).trim()
        const identidade = "Elfa. ".repeat(1500).trim()
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: "L".repeat(200), profile: { identidade }, sheet: { weight, eyes, age } }) })
        await completeInterview(campaignId, "character", ids.ana)
        const character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        // Nome acima do limite é cortado (o destino tem limite), sem invalidar o resto.
        expect(character!.name).toBe("L".repeat(60))
        expect((character!.profile as unknown as Record<string, string>).identidade).toBe(identidade)
        expect(await CharacterSheet.findById(character!.sheetId).lean()).toMatchObject({ weight, eyes, age, name: "L".repeat(60) })
    })

    it("síntese sem nome combinado: 409 CHARACTER_NAME_REQUIRED, nada gravado, entrevista segue proposta e nenhum retrato é pedido", async () => {
        const campaignId = await newCampaign("narrativo")
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Uma ladra." }, ids.ana))
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: null, profile: { identidade: "Ladra" }, sheet: null }) })
        await expect(completeInterview(campaignId, "character", ids.ana)).rejects.toMatchObject({ status: 409, code: "CHARACTER_NAME_REQUIRED" })
        const character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        expect(character).toMatchObject({ name: "", interview: { status: "in-progress" } })
        expect(character!.portrait?.status ?? null).toBeNull()
        const interview = await MaddoxInterviewModel.findOne({ campaignId, kind: "character" }).lean()
        expect(interview).toMatchObject({ status: "proposed", generating: null })
        await portraits.waitForCharacterPortraits()
        expect(generateAndStoreDndImage).not.toHaveBeenCalled()

        // Confirmar de novo com o nome combinado conclui e pede o retrato.
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: "Nyx", profile: { identidade: "Ladra" }, sheet: null }) })
        await completeInterview(campaignId, "character", ids.ana)
        await portraits.waitForCharacterPortraits()
        expect((await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean())).toMatchObject({ name: "Nyx", portrait: { status: "done" } })
    })
})

describe("retrato do personagem (DND-31)", () => {
    async function concludedCharacter(rigor: "narrativo" = "narrativo") {
        const campaignId = await newCampaign(rigor)
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        scripted.push(proposalReply())
        await run(await interviews.sendInterviewMessage(campaignId, "character", { content: "Uma ladra." }, ids.ana))
        generateAiText.mockResolvedValueOnce({ text: JSON.stringify({ name: "Nyx", profile: { identidade: "Ladra de olhos cinzentos" }, sheet: null }) })
        await completeInterview(campaignId, "character", ids.ana)
        return campaignId
    }

    it("prompt puro: nome, campanha, estilo, aparência e perfil (sem menções cruas nem seções vazias)", () => {
        const prompt = portraits.buildCharacterPortraitPrompt({
            campaignName: "Brumas",
            style: "aquarela",
            name: "Nyx",
            profile: { identidade: "Elfa [Ladina](#mention:Classe:abc)", origem: "a definir durante a história", personalidade: "Teimosa" },
            sheet: { race: "Elfo", hair: "prateado", eyes: "" },
        })
        expect(prompt).toContain('Retrato do personagem jogador "Nyx" da campanha de RPG "Brumas"')
        expect(prompt).toContain("Estilo visual desta mesa: aquarela")
        expect(prompt).toContain("- Raça: Elfo")
        expect(prompt).toContain("- Cabelo: prateado")
        expect(prompt).not.toContain("Olhos")
        expect(prompt).toContain("Elfa Ladina")
        expect(prompt).not.toContain("#mention")
        expect(prompt).not.toContain("a definir durante a história")
        expect(prompt).not.toContain("Teimosa")
    })

    it("falha do gerador (ou indisponível): retrato 'failed', sem imagem; o dono gera de novo uma vez só", async () => {
        generateAndStoreDndImage.mockRejectedValueOnce(Object.assign(new Error("Gerador indisponível"), { status: 409 }))
        const campaignId = await concludedCharacter()
        await portraits.waitForCharacterPortraits()
        let character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        expect(character).toMatchObject({ portraitUrl: null, portrait: { status: "failed", error: "Não foi possível gerar o retrato do personagem." } })
        expect((await campaigns.getCampaignDetail(campaignId, ids.ana)).myCharacter!.portraitStatus).toBe("failed")

        await expect(portraits.retryCharacterPortrait(campaignId, ids.owner)).rejects.toMatchObject({ status: 404 })
        await expect(portraits.retryCharacterPortrait(campaignId, ids.stranger)).rejects.toMatchObject({ status: 404 })
        const results = await Promise.allSettled([portraits.retryCharacterPortrait(campaignId, ids.ana), portraits.retryCharacterPortrait(campaignId, ids.ana)])
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
        expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { status: 409, code: "PORTRAIT_NOT_RETRYABLE" } })
        await portraits.waitForCharacterPortraits()
        expect(generateAndStoreDndImage).toHaveBeenCalledTimes(2)
        character = await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()
        expect(character).toMatchObject({ portraitUrl: "/api/upload?key=maddox/retrato.png", portrait: { status: "done" } })
        // Pronto: nada de nova geração.
        await expect(portraits.retryCharacterPortrait(campaignId, ids.ana)).rejects.toMatchObject({ status: 409, code: "PORTRAIT_NOT_RETRYABLE" })
        expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ portrait: "nova tentativa" }) }))
    })

    it("gerador que não responde: o teto de tempo aborta a geração, o retrato fica 'failed' e a nova tentativa funciona", async () => {
        const original = portraits.portraitTiming.timeoutMs
        portraits.portraitTiming.timeoutMs = 50
        let signal: AbortSignal | undefined
        generateAndStoreDndImage.mockImplementationOnce((input: { signal?: AbortSignal }) => {
            signal = input.signal
            return new Promise(() => undefined)
        })
        try {
            const campaignId = await concludedCharacter()
            await portraits.waitForCharacterPortraits()
            expect(signal?.aborted).toBe(true)
            expect(await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()).toMatchObject({ portraitUrl: null, portrait: { status: "failed", error: "Não foi possível gerar o retrato do personagem." } })

            await portraits.retryCharacterPortrait(campaignId, ids.ana)
            await portraits.waitForCharacterPortraits()
            expect(generateAndStoreDndImage).toHaveBeenCalledTimes(2)
            expect(await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean()).toMatchObject({ portraitUrl: "/api/upload?key=maddox/retrato.png", portrait: { status: "done" } })
        } finally {
            portraits.portraitTiming.timeoutMs = original
        }
    })

    it("antes de concluir a entrevista não há retrato para gerar (409 INTERVIEW_REQUIRED)", async () => {
        const campaignId = await newCampaign()
        await finishScenario(campaignId)
        await run((await interviews.startInterview(campaignId, "character", ids.ana)).turn!)
        await expect(portraits.retryCharacterPortrait(campaignId, ids.ana)).rejects.toMatchObject({ status: 409, code: "INTERVIEW_REQUIRED" })
    })

    it("personagem antigo concluído sem imagem pode gerar o retrato; com retrato enviado, não", async () => {
        const campaignId = await concludedCharacter()
        await portraits.waitForCharacterPortraits()
        await MaddoxCharacterModel.updateOne({ userId: ids.ana }, { $set: { portraitUrl: null }, $unset: { portrait: "" } })
        await portraits.retryCharacterPortrait(campaignId, ids.ana)
        await portraits.waitForCharacterPortraits()
        expect((await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean())!.portraitUrl).toBe("/api/upload?key=maddox/retrato.png")

        await MaddoxCharacterModel.updateOne({ userId: ids.ana }, { $set: { portraitUrl: "/uploads/antigo.png" }, $unset: { portrait: "" } })
        await expect(portraits.retryCharacterPortrait(campaignId, ids.ana)).rejects.toMatchObject({ code: "PORTRAIT_NOT_RETRYABLE" })
    })

    it("retrato preso (processo reiniciado) vira 'failed' na leitura da campanha; o que está gerando no processo não", async () => {
        const campaignId = await concludedCharacter()
        await portraits.waitForCharacterPortraits()
        const old = new Date(Date.now() - 10 * 60 * 1000)
        await MaddoxCharacterModel.updateOne({ userId: ids.ana }, { $set: { portraitUrl: null, portrait: { status: "generating", error: null, startedAt: old, completedAt: null } } })
        const detail = await campaigns.getCampaignDetail(campaignId, ids.ana)
        expect(detail.myCharacter!.portraitStatus).toBe("failed")
        expect((await MaddoxCharacterModel.findOne({ userId: ids.ana }).lean())!.portrait!.status).toBe("failed")

        // Recente: continua gerando.
        await MaddoxCharacterModel.updateOne({ userId: ids.ana }, { $set: { portrait: { status: "generating", error: null, startedAt: new Date(), completedAt: null } } })
        expect((await campaigns.getCampaignDetail(campaignId, ids.ana)).myCharacter!.portraitStatus).toBe("generating")
    })
})
