import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import type { CreateMaddoxCampaignInput } from "@/features/maddox/campaign-schemas"
import { ai, resetStructurer, story, part } from "../campaigns/structure/mocks"
import { publishToChannels } from "@/lib/pusher/channels"
import { maddoxUserChannel } from "@/lib/pusher/channel-names"

/**
 * Critério de aceite do Maddox 4: campanha narrativa com 2 jogadores por mais de 5 turnos, com o narrador REAL
 * (`narrator.ts`, ferramentas e prompt) sobre um `streamText` roteirizado — o modelo chama as ferramentas de verdade e
 * o teste confere a persistência no banco e o estado entregue ao prompt dos turnos seguintes.
 */

type ToolCall = { name: string; input: Record<string, unknown>; observe?: (result: unknown) => void }
type Step = { tools?: ToolCall[]; text?: string | (() => string); failAfterTools?: boolean }

const calls: { instructions: string; userText: string; toolNames: string[] }[] = []
/** Roteiro por geração (na ordem em que o narrador é chamado). */
const script: Step[][] = []
const failNext = { value: false }
const pauseReview = vi.fn<(signal?: AbortSignal) => Promise<void>>()
const schedulePicture = vi.fn()
vi.mock("@/features/maddox/server/scene-images", async importOriginal => ({
    ...await importOriginal<typeof import("@/features/maddox/server/scene-images")>(),
    narratorSceneImageContext: async () => ({ situations: [{ key: "new-location", label: "Local", description: "Chegada" }] }),
    checkSceneImageRequest: async () => ({ ok: true }),
    loadSceneImageEnvironment: async () => ({}),
    scheduleAutoNpcPortraits: vi.fn(async () => []),
    scheduleNpcPortraits: async () => undefined,
    scheduleSceneImage: (...args: unknown[]) => schedulePicture(...args),
}))
const agreement = "Negociação, sem combate obrigatório."
const conflict = "As guildas disputam o abastecimento."
const secret = "A conselheira envenenou o poço."
const letter = "O escrivão falsificou o selo."
const hidingPlace = "O original está no farol."
const open = "Abro a gaveta e leio a carta."
vi.mock("@/lib/ai/catalog", () => ({ listAiModels: async () => [{ id: "gemini-test", contextWindow: 32000 }] }))
const reviews: { conhecido: unknown; privado: unknown; saída: string }[] = []
vi.mock("@/features/perfix/server/access", () => ({
    resolveAccess: vi.fn(), requirePermissions: vi.fn(),
    authorityTransaction: async (_access: unknown, _keys: string[], apply: () => Promise<unknown>) => apply(),
}))
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../campaigns/structure/mocks")).structurer)
const prepareModel = vi.hoisted(() => vi.fn<(request: Record<string, unknown>) => Promise<Record<string, unknown>>>(async () => ({ model: {}, takeStepCost: () => null, dispose: async () => undefined })))

vi.mock("@/lib/db", () => ({
    dbConnect: vi.fn(async () => undefined),
    recordAudit: vi.fn(async () => undefined),
    AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => undefined) }))
vi.mock("@/features/maddox/server/game-presence", () => ({ onlineUserIds: vi.fn(async () => null) }))
/** Configuração salva de um caso (DND-81); sem ela, a configuração fixa abaixo. */
const savedSettings = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/features/maddox/server/settings", () => ({
    loadMaddoxSettings: vi.fn(async () => ({
        settings: savedSettings.current ?? {
            enabled: true,
            interviewer: {}, interviewerInstructions: "",
            main: { provider: "gemini", model: "gemini-test", agent: null, variant: null, temperature: null, maxOutputTokens: null },
            instructions: "Você é Maddox, o mestre.",
            avatar: { url: null },
            opencode: { deleteOnCampaignEnd: true, directory: null, mcpUrl: null },
            jev: {},
        },
        isDefault: false,
        updatedAt: null,
    })),
    maddoxAvailability: vi.fn(async () => ({ available: true, reason: null })),
}))
vi.mock("@/features/ai/server/settings", () => ({
    availability: vi.fn(async () => ({ available: true, reason: null })),
    loadImageGeneratorSettings: async () => ({ settings: {} }),
    availabilityOfImageGenerator: async () => ({ available: false }),
}))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "- Narre sempre com calma.") }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/lib/ai/stream", () => ({
    prepareModel,
    generateAiText: async (request: Parameters<typeof ai.generate>[0] & { title: string; signal?: AbortSignal; dispatch: () => Promise<void> }) => {
        if (request.title?.startsWith("Maddox · validação")) return { text: '{"valid":true}' }
        if (request.title === "Maddox · consolidação da entrevista") {
            if (!request.prompt.includes(conflict) || !request.prompt.includes(agreement)) throw new Error("Síntese ausente")
            return { text: JSON.stringify({ setting: { universo: "Ravena", contexto: conflict }, openingSituation: "A cidade está sem água.", agreements: [agreement] }) }
        }
        if (request.title === "Maddox · sigilo da aventura") {
            if (Buffer.byteLength(request.prompt) > 32000) throw new Error("Janela excedida")
            await request.dispatch?.()
            const decision = JSON.parse(request.prompt)
            reviews.push(decision)
            if (decision.saída.includes("Farol aceso")) await pauseReview(request.signal)
            if (decision.saída.includes(letter)) {
                const witnessed = decision.evidências.some((e: { semRolagem?: string; actions: string[] }) => e.semRolagem && e.actions.includes(open))
                const confirmed = decision.conhecido?.narraçãoConfirmada?.includes(letter)
                return { text: (witnessed || confirmed) && JSON.stringify(decision.privado).includes(letter) ? "LIBERAR" : "RECUSAR" }
            }
            const leak = JSON.stringify(decision.privado).includes(secret) && /veneno|envenenou/.test(decision.saída)
            return { text: leak ? "RECUSAR" : "LIBERAR" }
        }
        await request.dispatch()
        return ai.generate(request)
    },
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("ai", () => ({
    dynamicTool: (def: unknown) => def,
    stepCountIs: (count: number) => ({ count }),
    streamText: (options: { instructions: string; messages: { content: string }[]; tools: Record<string, { execute: (input: unknown, meta: unknown) => Promise<unknown> }> }) => {
        const steps = script.shift() ?? [{ text: "O mundo segue." }]
        calls.push({ instructions: options.instructions, userText: options.messages[0]!.content, toolNames: Object.keys(options.tools) })
        return {
            fullStream: (async function* () {
                if (failNext.value) {
                    failNext.value = false
                    yield { type: "error", error: new Error("provedor fora do ar") }
                    return
                }
                let index = 0
                for (const step of steps) {
                    yield { type: "start-step" }
                    for (const call of step.tools ?? []) {
                        const toolCallId = `call-${index++}`
                        yield { type: "tool-call", toolCallId, toolName: call.name, input: call.input }
                        try {
                            const output = await options.tools[call.name]!.execute(call.input, { toolCallId })
                            call.observe?.(output)
                            yield { type: "tool-result", toolCallId, toolName: call.name, output }
                        } catch (error) {
                            yield { type: "tool-error", toolCallId, toolName: call.name, error }
                        }
                    }
                    if (step.failAfterTools) {
                        yield { type: "error", error: new Error("falha depois da ferramenta") }
                        return
                    }
                    const text = typeof step.text === "function" ? step.text() : step.text
                    if (text) for (const piece of text.match(/[\s\S]{1,12}/g) ?? []) yield { type: "text-delta", text: piece }
                }
                yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } }
            })(),
        }
    },
}))

vi.mock("@/features/engramind/server/campaign-memories", async () => (await import("../../helpers/campaign-memories-mock")).campaignMemoriesModule)
const { campaignMemoriesStore } = await import("../../helpers/campaign-memories-mock")
const { MaddoxCampaignMemberModel, MaddoxCampaignMessageModel, MaddoxCampaignModel, MaddoxCharacterModel, MaddoxCombatModel, MaddoxNpcModel } = await import("@/features/maddox/models")
const campaigns = await import("@/features/maddox/server/campaigns")
const game = await import("@/features/maddox/server/game")
const { subscribeGameLive, waitForCampaignIdle } = await import("@/features/maddox/server/game-live")

let mongo: MongoMemoryServer

async function seedUser(username: string) {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection.collection("users").insertOne({ _id, username, name: username.toUpperCase(), email: `${username}@example.com`, status: "active", deleted: false, roles: [], createdAt: new Date(), updatedAt: new Date() })
    return String(_id)
}

async function giveCharacter(campaignId: string, userId: string, name: string, profile: Record<string, string>) {
    const member = await MaddoxCampaignMemberModel.findOne({ campaignId, userId }).lean()
    const character = await MaddoxCharacterModel.create({ campaignId, memberId: member!._id, userId, name, profile, interview: { status: "done", scriptVersion: 0 } })
    await MaddoxCampaignMemberModel.updateOne({ _id: member!._id }, { $set: { characterId: character._id } })
}

async function narrativeTable(options: Partial<Pick<CreateMaddoxCampaignInput, "rigor" | "combatDifficulty" | "progression">> = {}) {
    const owner = await seedUser("dono")
    const created = await campaigns.createCampaign({ name: "Brumas do Norte", rigor: "narrativo", ...options }, owner)
    await MaddoxCampaignModel.updateOne({ _id: created.id }, { $set: { "scenarioInterview.status": "done", setting: "## Universo\nUm porto envolto em névoa.", openingSituation: "O farol do porto se apagou." } })
    const token = (await campaigns.getInviteLink(created.id, owner)).token
    const player = await seedUser("jogadora")
    await campaigns.joinByInvite(token, player)
    await giveCharacter(created.id, owner, "Lyra", { capacidades: "Arqueira, sem magia." })
    await giveCharacter(created.id, player, "Doran", { capacidades: "Ferreiro forte." })
    return { id: created.id, owner, player }
}

async function playersTurn(id: string, owner: string, player: string, turn: number) {
    await game.submitGameAction(id, { kind: "declaration", content: `Lyra age no turno ${turn}.` }, owner)
    await game.submitGameAction(id, { kind: "declaration", content: `Doran age no turno ${turn}.` }, player)
    await waitForCampaignIdle(id)
}

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_narrator_campaign_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init(), MaddoxCampaignMessageModel.init(), MaddoxNpcModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
})

beforeEach(async () => {
    campaignMemoriesStore.reset()
    await Promise.all([
        mongoose.connection.collection("users").deleteMany({}),
        MaddoxCampaignModel.deleteMany({}),
        MaddoxCampaignMemberModel.deleteMany({}),
        MaddoxCharacterModel.deleteMany({}),
        MaddoxCampaignMessageModel.deleteMany({}),
        MaddoxNpcModel.deleteMany({}),
        MaddoxCombatModel.deleteMany({}),
        mongoose.connection.collection("charactersheets").deleteMany({}),
    ])
    calls.length = 0
    reviews.length = 0
    pauseReview.mockReset()
    schedulePicture.mockReset()
    script.length = 0
    savedSettings.current = null
})

it.each(["narrativo", "flexivel"] as const)("da confirmação à abertura: protege segredos e autoriza descobertas sem rolagem (%s)", async rigor => {
    resetStructurer()
    const owner = await seedUser("dono")
    const player = await seedUser("jogadora")
    const { id } = await campaigns.createCampaign({ name: "Ravena", rigor }, owner)
    await campaigns.joinByInvite((await campaigns.getInviteLink(id, owner)).token, player)
    const { MaddoxInterviewModel } = await import("@/features/maddox/models")
    const { completeInterview } = await import("@/features/maddox/server/interview-consolidation")
    await MaddoxInterviewModel.create({ campaignId: id, userId: owner, kind: "scenario", status: "proposed", scriptVersion: 0,
        messages: [{ id: crypto.randomUUID(), role: "maddox", content: `${conflict} ${agreement}`, proposal: true }] })
    await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { status: "interview", "scenarioInterview.status": "proposed" } })
    ai.answers.check = () => ({ compatible: true, correction: "" })
    ai.answers.foundation = prompt => {
        const base = story.foundation!(prompt) as { story: object }
        if (!prompt.includes(conflict) || !prompt.includes(agreement)) throw new Error("Cenário incompleto")
        return { ...base, story: { ...base.story, premise: [part("Seca.", [], true)], conflict: [part(conflict, ["E1"])] } }
    }
    ai.answers.outline = prompt => {
        const outline = story.outline!(prompt) as { chapters: { from: number | null; to: number | null }[] }
        for (const row of outline.chapters) row.from = row.to = null
        return outline
    }
    ai.answers.cast = prompt => {
        const cast = story.cast!(prompt) as { sheets: { text: ReturnType<typeof part>[] }[] }
        cast.sheets[1]!.text.push(part(secret, [], true))
        cast.sheets[1]!.text.push(part(`Na gaveta há uma confissão assinada: ${letter}`, [], true))
        cast.sheets[1]!.text.push(part(hidingPlace, [], true))
        return cast
    }
    const lobby = await completeInterview(id, "scenario", owner)
    expect(lobby.preparation?.ready).toBe(false)
    await giveCharacter(id, owner, "Lyra", {})
    await giveCharacter(id, player, "Doran", {})
    await vi.waitFor(async () => expect((await campaigns.getCampaignDetail(id, player)).preparation).toMatchObject({ ready: true, revision: lobby.preparation!.revision }))
    expect(ai.generate.mock.calls.some(([input]) => input.prompt.includes(agreement))).toBe(true)
    const lines: unknown[] = []
    const unsubscribe = subscribeGameLive(id, line => lines.push(line))
    const guide = { id: "", title: "" }
    const world = vi.fn((result: unknown) => {
        const { participants } = result as { participants: { id: string; data: { title: string } }[] }
        const mira = participants.find(p => p.data.title === "Mira")!
        guide.id = mira.id
        guide.title = mira.data.title
    })
    const drafted = vi.fn()
    const reminderId = new mongoose.Types.ObjectId()
    const memories = await import("@/features/engramind/server/campaign-memories")
    const save = memories.saveCampaignMemory
    let transientFailure = true
    const writes = vi.spyOn(memories, "saveCampaignMemory").mockImplementation(async (campaignId, input) => {
        if (input.title === "Rede ausente") throw Object.assign(new Error("Sem integração"), { code: "ENGRAMIND_NOT_CONFIGURED" })
        if (input.title === "Registro recusado") throw Object.assign(new Error("Resposta privada"), { code: "ENGRAMIND_REJECTED" })
        if (input.title === "Registro temporário" && transientFailure) {
            transientFailure = false
            throw Object.assign(new Error("Falha transitória"), { code: "ENGRAMIND_UNAVAILABLE" })
        }
        return save(campaignId, input)
    })
    const saveLetter = { name: "save_memory", input: { title: "Confissão", kind: "fato", text: letter, visibility: "players" }, observe: drafted }
    script.push([{ tools: [
        { name: "get_planned_world", input: {}, observe: world },
        { name: "save_memory", input: { title: "O poço", kind: "local", text: secret, visibility: "players" } },
    ], text: () => guide.title ? `${guide.title} pergunta: ${conflict} Como vão negociar?` : "" }],
    [{ tools: [saveLetter,
        { name: "save_memory", input: { kind: "fato", title: "Chave", text: "Versão pública antiga", visibility: "players" } },
        { name: "save_memory", input: { kind: "fato", title: "CHAVE", text: "Versão reservada", visibility: "master" } },
    ], text: "A gaveta está fechada." }],
    [{ tools: [saveLetter], failAfterTools: true }],
    [{ tools: [saveLetter,
        { name: "resolve_reminder", input: { lembranca: String(reminderId), guardar: true, titulo: "Lanterna", texto: "Temos uma lanterna." } },
        ...["Rede ausente", "Registro recusado"].map(title => ({ name: "save_memory", input: { title, kind: "fato", text: "Está claro." } })),
        { name: "update_campaign_state", input: { scene: "Farol aceso" } },
        { name: "save_memory", input: { title: "Registro temporário", kind: "fato", text: "A luz voltou." } },
        { name: "save_npc", input: { name: "Vigia", newName: "Lia", publicDescription: "Guardiã do farol", visibility: "players" } },
        { name: "save_npc", input: { name: "Ivo", publicDescription: "Aprendiz", visibility: "players" } },
        { name: "request_scene_image", input: { situacao: "new-location", descricaoVisual: "Lia e Ivo na porta do farol.", npcs: ["Lia", "Ivo"] } },
    ], text: `Lia e Ivo abrem a porta do farol. Na gaveta, a carta assinada confirma: ${letter}` }],
    [{ text: "Foi a conselheira que pôs veneno na água." }])
    await game.startCampaign(id, owner)
    await waitForCampaignIdle(id)
    expect(calls[0]!.instructions).toContain(conflict)
    expect(calls[0]!.instructions).toContain(agreement)
    expect(world).toHaveBeenCalledWith(expect.objectContaining({ participants: expect.arrayContaining([expect.objectContaining({ data: expect.objectContaining({ title: "Mira" }) })]) }))
    expect((await MaddoxCampaignMessageModel.findOne({ campaignId: id, kind: "narration" }).lean())?.content).toContain(`Mira pergunta: ${conflict} Como vão negociar?`)
    await playersTurn(id, owner, player, 2)
    const { searchJournal } = await import("@/features/maddox/server/journal")
    expect(campaignMemoriesStore.all(id)).toContainEqual(expect.objectContaining({ visibility: "master", text: "Versão reservada" }))
    expect(JSON.stringify(await searchJournal(id, { q: "chave" }, player))).not.toMatch(/Versão reservada|Versão pública antiga/)
    expect(reviews.some(r => r.saída.includes("Versão pública antiga"))).toBe(false)
    expect(reviews.some(r => r.saída.includes(letter))).toBe(true)
    expect(campaignMemoriesStore.all(id).some(m => m.text.includes(letter))).toBe(false)
    await MaddoxCampaignMessageModel.create({ _id: reminderId, campaignId: id, turnNumber: 2, phase: "players", kind: "reminder", characterName: "Lyra", content: "Temos uma lanterna.", reminder: { status: "pending", jobId: null } })
    await game.submitGameAction(id, { kind: "declaration", content: open }, owner)
    await game.submitGameAction(id, { kind: "pass" }, player)
    await waitForCampaignIdle(id)
    expect(drafted).toHaveBeenCalledTimes(2)
    expect(drafted).toHaveBeenLastCalledWith(expect.objectContaining({ draft: true }))
    expect(await MaddoxCampaignMessageModel.exists({ campaignId: id, kind: "narration", turnNumber: 3 })).toBeNull()
    expect(JSON.stringify(await searchJournal(id, { q: "escrivão" }, player))).not.toContain(letter)
    expect(campaignMemoriesStore.all(id).some(m => m.text.includes(letter))).toBe(false)
    const retry = async () => {
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "turn.failedAt": new Date(0) } })
        await game.evaluateTurn(new mongoose.Types.ObjectId(id))
    }
    const { MADDOX_MASTER_GENERATION_TIMEOUT_MS } = await import("@/features/maddox/constants")
    let pending: AbortSignal | undefined
    let expire: (() => void) | undefined
    const originalTimer = globalThis.setTimeout
    const clock = vi.spyOn(globalThis, "setTimeout").mockImplementation(((cb: () => void, ms: number, ...args: unknown[]) => {
        if (ms === MADDOX_MASTER_GENERATION_TIMEOUT_MS) expire = cb
        return originalTimer(cb, ms, ...args)
    }) as typeof setTimeout)
    pauseReview.mockImplementationOnce(async signal => {
        pending = signal
        expire?.()
        return new Promise<void>(() => {})
    })
    try {
        await retry()
        await waitForCampaignIdle(id)
    } finally { clock.mockRestore() }
    expect(pending?.aborted).toBe(true)
    expect((await MaddoxCampaignModel.findById(id).lean())?.turn).toMatchObject({ failedAt: expect.any(Date), generating: null })
    const narration = { campaignId: id, kind: "narration" as const, turnNumber: 3 }
    const recorded = await MaddoxCampaignMessageModel.findOne(narration).select("+pendingPublications").lean()
    expect(recorded?.pendingPublications?.requests.map(r => r.tool)).toEqual(["update_campaign_state", "save_memory", "save_npc", "save_npc", "request_scene_image"])
    expect((await MaddoxCampaignMessageModel.findById(reminderId).lean())?.reminder?.status).toBe("saved")
    const attempt = recorded!.pendingPublications!.requests[0]!.sending!
    expect(attempt).toBeTruthy()
    await retry()
    await waitForCampaignIdle(id)
    expect(pauseReview).toHaveBeenCalledTimes(1)
    const ownerState = await game.getGameState(id, owner)
    expect(ownerState.turn.reviewRetry).toBe(attempt)
    expect(ownerState.messages.find(m => m.id === String(recorded!._id))?.memoryWarning).toBe(true)
    const playerState = await game.getGameState(id, player)
    expect(playerState.turn.reviewRetry).toBe("waiting")
    expect(playerState.messages.find(m => m.id === String(recorded!._id))?.memoryWarning).toBeUndefined()
    await expect(game.confirmReviewRetry(id, player, attempt)).rejects.toMatchObject({ code: "OWNER_ONLY" })
    await expect(game.confirmReviewRetry(id, owner, crypto.randomUUID())).rejects.toMatchObject({ code: "REVIEW_CHANGED" })
    await game.confirmReviewRetry(id, owner, attempt)
    await waitForCampaignIdle(id)
    await expect(game.confirmReviewRetry(id, owner, attempt)).rejects.toMatchObject({ code: "REVIEW_CHANGED" })
    expect((await MaddoxCampaignMessageModel.findOne(narration).select("+pendingPublications").lean())?.pendingPublications?.requests[0]).toMatchObject({ tool: "save_memory", verdict: "approved" })
    expect(await MaddoxCampaignMessageModel.findOne(narration).lean()).not.toHaveProperty("pendingPublications")
    expect(schedulePicture).not.toHaveBeenCalled()
    expect(campaignMemoriesStore.all(id).filter(m => m.text.includes(letter))).toHaveLength(1)
    const callsBefore = calls.length
    await MaddoxNpcModel.create({ campaignId: id, name: "Vigia", nameKey: "vigia", visibility: "master" })
    const { scheduleAutoNpcPortraits } = await import("@/features/maddox/server/scene-images")
    vi.mocked(scheduleAutoNpcPortraits).mockRejectedValueOnce(new Error("Queda após gravar a NPC"))
    await retry()
    await waitForCampaignIdle(id)
    expect(await MaddoxNpcModel.exists({ campaignId: id, name: "Lia", visibility: "players" })).toBeTruthy()
    expect(schedulePicture).not.toHaveBeenCalled()
    await retry()
    await waitForCampaignIdle(id)
    expect(calls).toHaveLength(callsBefore)
    expect(pauseReview).toHaveBeenCalledTimes(2)
    expect(reviews.filter(r => r.saída.includes("Registro temporário"))).toHaveLength(1)
    for (const title of ["Lanterna", "Registro recusado", "Rede ausente"])
        expect(writes.mock.calls.filter(([, input]) => input.title === title)).toHaveLength(1)
    expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.phase).toBe("players")
    writes.mockRestore()
    expect(reviews.filter(r => r.saída.includes("save_memory") && r.saída.includes(letter))).toHaveLength(2)
    expect((await MaddoxCampaignModel.findById(id).lean())?.state).toMatchObject({ scene: "Farol aceso", updatedTurn: 3 })
    expect(await MaddoxNpcModel.exists({ campaignId: id, name: "Lia", visibility: "players" })).toBeTruthy()
    expect(await MaddoxNpcModel.exists({ campaignId: id, nameKey: "vigia" })).toBeNull()
    expect(await MaddoxNpcModel.countDocuments({ campaignId: id, name: "Ivo", visibility: "players" })).toBe(1)
    expect(schedulePicture).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ npcs: ["Lia", "Ivo"], messageId: recorded!._id, turnNumber: 3 }), expect.anything())
    expect(await MaddoxCampaignMessageModel.findOne(narration).select("+pendingPublications").lean()).not.toHaveProperty("pendingPublications")
    expect((await MaddoxCampaignMessageModel.findOne({ campaignId: id, kind: "narration", turnNumber: 3 }).lean())?.content).toContain(letter)
    expect(campaignMemoriesStore.all(id).filter(m => m.text.includes(letter))).toHaveLength(1)
    expect(JSON.stringify(await searchJournal(id, { q: "escrivão" }, player))).toContain(letter)
    await MaddoxCampaignModel.updateOne({ _id: id }, { $push: { chapters: { title: "Chegada", turnNumber: 1 } } })
    const { narrative, discoveryEvidence, publicationReview } = await import("@/features/maddox/server/plan/context")
    const next = await narrative((await MaddoxCampaignModel.findById(id).lean())!)
    expect(guide.id).toBeTruthy()
    expect(next.involved).not.toContain(guide.id)
    await playersTurn(id, owner, player, 4)
    unsubscribe()
    expect(reviews.some(r => r.saída.includes(secret) && JSON.stringify(r.privado).includes(secret) && !JSON.stringify(r.conhecido).includes(secret))).toBe(true)
    expect(reviews.some(r => r.saída.includes("veneno") && JSON.stringify(r.privado).includes(secret))).toBe(true)
    const events = vi.mocked(publishToChannels).mock.calls.filter(([channels]) => channels.includes(maddoxUserChannel(player)))
    expect(events.length).toBeGreaterThan(0)
    const exposed = JSON.stringify([events, lines, await campaigns.getCampaignDetail(id, player), await searchJournal(id, { q: "poço" }, player),
        await game.getGameState(id, player), await MaddoxCampaignMessageModel.find({ campaignId: id }).lean()])
    expect(exposed).not.toMatch(/conselheira|veneno|A cripta/)
    await MaddoxCampaignMessageModel.insertMany(Array.from({ length: 24 }, (_, i) => ({
        campaignId: id, turnNumber: 10+i, phase: "master", kind: "narration", content: "Chove na praça. ".repeat(200),
    })))
    const classifyHistory = vi.fn(async (instructions: string, prompt: string) => {
        if (Buffer.byteLength(prompt + instructions) > 32000) throw new Error("Janela excedida")
        const data = JSON.parse(prompt)
        if (data.saída === "Anoitece.") return "LIBERAR"
        if (!data.pendentes) return JSON.stringify({ pendentes: data.saída === both ? [letter, hidingPlace] : [data.saída] })
        const provas = Object.entries<string>(data.pendentes).flatMap(([index, fact]) =>
            JSON.stringify(data.histórico).includes(fact) ? [{ indice: Number(index), trecho: fact }] : [])
        return JSON.stringify({ provas })
    })
    const both = `${letter} ${hidingPlace}`
    const reviewLong = await publicationReview(id, lobby.preparation!.revision, next, {}, classifyHistory, [], [], 32000)
    await expect(reviewLong("Anoitece.")).resolves.toBeUndefined()
    expect(classifyHistory).toHaveBeenCalledOnce()
    await expect(reviewLong(letter)).resolves.toBeUndefined()
    expect(classifyHistory.mock.calls.length).toBeGreaterThan(4)
    await expect(reviewLong(secret)).rejects.toThrow(/sigilo/)
    await expect(reviewLong(both)).rejects.toThrow(/sigilo/)
    const later = await MaddoxCampaignMessageModel.create({ campaignId: id, turnNumber: 34, phase: "master", kind: "narration", content: hidingPlace })
    classifyHistory.mockClear()
    await expect(reviewLong(both)).resolves.toBeUndefined()
    expect(classifyHistory.mock.calls.some(([, p]) => JSON.stringify(JSON.parse(p).pendentes) === JSON.stringify({ 0: letter }))).toBe(true)
    await MaddoxCampaignMessageModel.collection.updateOne({ _id: later._id }, { $set: { discardedBy: { rewindId: crypto.randomUUID(), at: new Date() } } })
    await expect(reviewLong(both)).rejects.toThrow(/sigilo/)
    classifyHistory.mockResolvedValueOnce(JSON.stringify({ pendentes: [hidingPlace] }))
        .mockResolvedValueOnce(JSON.stringify({ provas: [{ indice: 0, trecho: hidingPlace }] }))
    await expect(reviewLong(hidingPlace)).rejects.toThrow(/sigilo/)
    await MaddoxNpcModel.create({ campaignId: id, name: "Mira", nameKey: "mira", visibility: "players", masterNotes: "Escondeu a prova na ponte." })
    for (const total of [9, 18]) {
        const evidence = discoveryEvidence({ kind: "continuation", turnNumber: 2, round: 1,
            declarations: [{ kind: "declaration", characterName: "Lyra", content: "Investigo o poço.", skipped: false }],
            results: [{ characterName: "Lyra", title: "Investigação", reason: "Identificar quem contaminou o poço", dc: 15, status: "rolled", mode: "normal", total, d20: total, modifier: 0, discarded: null, rolledByOwner: false, cancelReason: null }] })
        const classify = vi.fn(async (_instructions: string, prompt: string) => {
            const data = JSON.parse(prompt)
            return data.evidências[0]?.actions.includes("Investigo o poço.") ? "LIBERAR" : "RECUSAR"
        })
        const review = await publicationReview(id, lobby.preparation!.revision, next, {}, classify, evidence)
        if (total < 15) await expect(review(secret)).rejects.toThrow(/sigilo/)
        else await expect(review(secret)).resolves.toBeUndefined()
        expect(classify.mock.calls[0]![1]).toContain("Escondeu a prova na ponte.")
    }
})

it("abre com o conflito e os acordos, aceita um desvio e só registra o marco após a fala", async () => {
    const { owner, player, id } = await narrativeTable()
    const { applyPlan, EMPTY_PLAN } = await import("@/features/campaigns/plan/commands")
    const { EMPTY_STORY } = await import("@/features/campaigns/plan/story")
    const { versions, runs } = await import("@/features/maddox/models/maddox-plan")
    const revision = crypto.randomUUID()
    const chapter = crypto.randomUUID()
    const mark = crypto.randomUUID()
    const conflict = "Duas facções disputam a água."
    const content = applyPlan({ ...EMPTY_PLAN, story: { ...EMPTY_STORY, conflict } }, [
        { type: "add", kind: "chapter", id: chapter, parentId: null, index: null, changes: { title: "A seca" } },
        { type: "add", kind: "milestone", id: mark, parentId: chapter, index: null, changes: { title: "Conselho" } },
        { type: "add", kind: "chapter", id: crypto.randomUUID(), parentId: null, index: null, changes: { title: "SEGREDO-FUTURO" } },
    ])
    await versions().insertOne({ _id: revision, campaignId: id, source: "entrevista", opening: "No porto", agreements: ["Negociação, sem combate obrigatório."], content })
    await runs().updateOne({ _id: revision }, { $set: { campaignId: id, state: "ready", progress: { stage: "milestones", done: 1, total: 1 } } }, { upsert: true })
    await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { plan: { revision, current: revision, original: revision } } })
    script.push([{ tools: [{ name: "get_narrative_plan", input: {} }, { name: "update_campaign_state", input: { reached: [mark], scene: "Conselho" } }], text: "Os dois líderes pedem água. Como vão negociar?" }], [{ text: "A cisterna resolve a disputa." }])
    await game.startCampaign(id, owner)
    await waitForCampaignIdle(id)
    expect(calls[0]!.instructions).toContain(conflict)
    expect(calls[0]!.instructions).toContain("sem combate obrigatório")
    expect(calls[0]!.instructions).not.toContain("SEGREDO-FUTURO")
    const message = await MaddoxCampaignMessageModel.findOne({ campaignId:id, kind:"narration" }).select("+planEvent").lean()
    expect(message?.planEvent).toMatchObject({ chapter, reached: [mark] })
    expect(message?.content).toContain("negociar")
    await game.submitGameAction(id, {kind:"declaration", content:"Abrimos uma cisterna."}, owner)
    await game.submitGameAction(id, {kind:"pass"}, player)
    await waitForCampaignIdle(id)
    expect(calls[1]!.instructions).toContain(`"reached":["${mark}"]`)
    expect(calls[1]!.userText).toContain("cisterna")
    expect(JSON.stringify(await game.getGameState(id, player))).not.toContain(mark)
})

describe("DND-81 — narrador com provedor customizado salvo", () => {
    it("a narração chega ao adaptador com o provedor, o modelo e a variante salvos", async () => {
        const { DEFAULT_MADDOX_SETTINGS, maddoxSettingsSchema } = await import("@/features/maddox/schemas")
        // Como `loadMaddoxSettings` relê o salvo: pelo schema da configuração (o salvamento está coberto em settings.test.ts).
        savedSettings.current = maddoxSettingsSchema.parse({
            ...DEFAULT_MADDOX_SETTINGS,
            enabled: true,
            main: { provider: "custom-kado", model: "kado-large", agent: null, variant: "high", temperature: 0.6, maxOutputTokens: 2048 },
        }) as unknown as Record<string, unknown>
        const { id, owner } = await narrativeTable()
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        expect(prepareModel.mock.calls.at(-1)![0]).toMatchObject({ provider: "custom-kado", model: "kado-large", variant: "high", consumption: { origin: "maddox-narration" } })
    })
})

describe("DND-80 — usuário final das gerações do Maddox", () => {
    it("narração usa o dono da campanha; a pergunta usa quem perguntou; a pergunta de um Personagem Opex usa o dono", async () => {
        const { id, owner, player } = await narrativeTable()
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        expect(prepareModel.mock.calls.at(-1)![0]).toMatchObject({ endUser: owner, consumption: { origin: "maddox-narration" } })

        const { aiMaddoxMaster } = await import("@/features/maddox/server/narrator")
        const sink = { delta: () => undefined, tool: () => undefined }
        const ask = async (userId: string) => {
            const question = await MaddoxCampaignMessageModel.create({ campaignId: new mongoose.Types.ObjectId(id), turnNumber: 1, phase: "players", kind: "question", userId, characterName: "Doran", content: "Há guardas?" })
            script.push([{ text: "Dois guardas." }])
            await aiMaddoxMaster.answer({ campaignId: id, jobId: `job-${String(question._id)}`, turnNumber: 1, questionId: String(question._id), characterName: "Doran", question: "Há guardas?" }, sink)
            return prepareModel.mock.calls.at(-1)![0]
        }
        expect(await ask(player)).toMatchObject({ endUser: player })
        expect(await ask(`opex:${String(new mongoose.Types.ObjectId())}`)).toMatchObject({ endUser: owner })
    })
})

describe("Maddox 4 — campanha narrativa de ponta a ponta", () => {
    it("2 jogadores, 6 narrações: o estado (NPCs, locais, missões, checkpoint, personagens) persiste entre os turnos e volta ao prompt", async () => {
        const { id, owner, player } = await narrativeTable()
        script.push(
            // Turno 1: abertura.
            [
                { text: "A névoa cobre o cais. **Bartolomeu**, o faroleiro, acena para vocês. O que vocês fazem?" },
                {
                    tools: [
                        { name: "update_campaign_state", input: { scene: "Cais na névoa", location: "Porto de Brumas", situation: "Farol apagado", pendingDecision: "Seguir Bartolomeu?" } },
                        { name: "save_npc", input: { name: "Bartolomeu", publicDescription: "Faroleiro idoso.", masterNotes: "Apagou o farol de propósito.", visibility: "players" } },
                    ],
                },
            ],
            // Turno 2.
            [{ tools: [{ name: "save_memory", input: { kind: "local", title: "Porto de Brumas", text: "Cais de madeira, tavernas e o farol ao norte." } }], text: "Vocês caminham pelo porto. O que vocês fazem?" }],
            // Turno 3.
            [
                {
                    tools: [
                        { name: "save_memory", input: { kind: "missao", title: "Reacender o farol", text: "Descobrir por que o farol apagou.", status: "ativa" } },
                        { name: "update_character_state", input: { characterName: "doran", currentState: "Mão esquerda queimada." } },
                    ],
                    text: "Bartolomeu pede ajuda com o farol. O que vocês fazem?",
                },
            ],
            // Turno 4: NPC atualizado (sem duplicar) e o checkpoint muda.
            [
                {
                    tools: [
                        { name: "save_npc", input: { name: "BARTOLOMEU", masterNotes: "Esconde um contrabandista no farol." } },
                        { name: "update_campaign_state", input: { location: "Escadaria do farol" } },
                    ],
                    text: "Vocês sobem a escadaria. O que vocês fazem?",
                },
            ],
            // Turno 5: missão concluída.
            [{ tools: [{ name: "save_memory", input: { kind: "missao", title: "Reacender o farol", text: "O farol voltou a brilhar.", status: "concluida" } }], text: "A luz volta ao farol. O que vocês fazem?" }],
            // Turno 6.
            [{ text: "Amanhece no porto. O que vocês fazem?" }],
        )

        const lines: { type: string }[] = []
        const unsubscribe = subscribeGameLive(id, (line) => lines.push(line))
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        for (let turn = 1; turn <= 5; turn++) await playersTurn(id, owner, player, turn)
        unsubscribe()

        // Seis narrações gravadas, turnos numerados e o turno 6 aberto para os jogadores.
        const narrationDocs = await MaddoxCampaignMessageModel.find({ campaignId: id, kind: "narration" }).sort({ turnNumber: 1 }).lean()
        expect(narrationDocs.map((doc) => doc.turnNumber)).toEqual([1, 2, 3, 4, 5, 6])
        expect(narrationDocs[0]!.content).toContain("Bartolomeu")
        const state = await game.getGameState(id, player)
        expect(state.turn).toMatchObject({ number: 6, phase: "players" })

        // Persistência no banco.
        const npcs = await MaddoxNpcModel.find({ campaignId: id }).lean()
        expect(npcs).toHaveLength(1)
        expect(npcs[0]).toMatchObject({ name: "Bartolomeu", publicDescription: "Faroleiro idoso.", masterNotes: "Esconde um contrabandista no farol." })
        const local = campaignMemoriesStore.all(String(id)).find((item) => item.kind === "local")
        expect(local).toMatchObject({ title: "Porto de Brumas", turnNumber: 2 })
        const quests = campaignMemoriesStore.all(String(id)).filter((item) => item.kind === "missao")
        expect(quests).toHaveLength(1)
        expect(quests[0]).toMatchObject({ title: "Reacender o farol", status: "concluida", text: "O farol voltou a brilhar.", turnNumber: 5 })
        const campaign = await MaddoxCampaignModel.findById(id).lean()
        expect(campaign!.state).toMatchObject({ scene: "Cais na névoa", location: "Escadaria do farol", updatedTurn: 4 })
        const doran = await MaddoxCharacterModel.findOne({ campaignId: id, name: "Doran" }).lean()
        expect(doran!.currentState).toBe("Mão esquerda queimada.")

        // O estado gravado volta ao prompt dos turnos seguintes.
        expect(calls).toHaveLength(6)
        expect(calls[0]!.toolNames).toEqual(expect.arrayContaining(["save_npc", "save_memory", "update_campaign_state", "update_character_state", "get_npc", "search_memories"]))
        expect(calls[0]!.instructions).toContain("Narre sempre com calma.")
        expect(calls[0]!.instructions).toContain("Não use dados, rolagens")
        expect(calls[1]!.instructions).toContain("**Bartolomeu**")
        expect(calls[1]!.instructions).toContain("[SÓ O MESTRE] Apagou o farol de propósito.")
        expect(calls[1]!.instructions).toContain("Local: Porto de Brumas")
        expect(calls[3]!.instructions).toContain("**Reacender o farol** [ativa]")
        expect(calls[3]!.instructions).toContain("Condição atual na história: Mão esquerda queimada.")
        expect(calls[5]!.instructions).toContain("[concluida]")
        expect(calls[2]!.userText).toContain("Lyra age no turno 2.")
        expect(calls[2]!.userText).toContain("Vocês caminham pelo porto.")
        // Uma só stream para a mesa inteira: 6 gerações ao vivo, cada uma terminando com a mensagem gravada.
        expect(lines.filter((line) => line.type === "live-start")).toHaveLength(6)
        expect(lines.filter((line) => line.type === "live-end")).toHaveLength(6)
    })

    it("pergunta ao mestre é respondida pelo narrador sem avançar o turno, com a tarefa de não avançar a cena", async () => {
        const { id, owner, player } = await narrativeTable()
        script.push([{ text: "Abertura." }], [{ text: "Há dois guardas na porta." }])
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        await game.submitGameAction(id, { kind: "declaration", content: "Lyra observa." }, owner)
        await (await import("@/features/maddox/server/reminders")).submitTalk(id, { texto: "Quantos guardas há?" }, player)
        await waitForCampaignIdle(id)
        const state = await game.getGameState(id, owner)
        expect(state.turn).toMatchObject({ number: 1, phase: "players" })
        expect(state.messages.find((message) => message.kind === "answer")!.content).toBe("Há dois guardas na porta.")
        expect(calls[1]!.userText).toContain("Jogador de **Doran**: Quantos guardas há?")
        expect(calls[1]!.userText).toContain("NÃO avance a cena")
        expect(calls[1]!.userText).toContain("**Lyra**: Lyra observa.")
    })

    it("densidade (DND-22): a narração segue a densidade da campanha; editada em andamento, vale na narração seguinte e não nas respostas", async () => {
        const { id, owner, player } = await narrativeTable()
        script.push([{ text: "Abertura." }], [{ text: "Há dois guardas." }], [{ text: "Turno 1 narrado." }])
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        expect(calls[0]!.userText).toContain("densidade **Equilibrada**")
        await campaigns.updateCampaign(id, { density: "concisa" }, owner)
        await (await import("@/features/maddox/server/reminders")).submitTalk(id, { texto: "Quantos guardas há?" }, player)
        await waitForCampaignIdle(id)
        expect(calls[1]!.userText).not.toContain("densidade")
        await playersTurn(id, owner, player, 1)
        expect(calls[2]!.userText).toContain("densidade **Concisa**")
        expect(calls[2]!.userText).toContain("até umas 60 palavras")
    })

    it("dificuldade dos combates (DND-42): só nos graus táticos, nas narrações (não nas respostas), e a edição vale na narração seguinte", async () => {
        const { id, owner, player } = await narrativeTable({ rigor: "rigoroso", combatDifficulty: "facil" })
        script.push([{ text: "Abertura." }], [{ text: "Há dois guardas." }], [{ text: "Turno 1 narrado." }])
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        expect(calls[0]!.userText).toContain("Dificuldade dos combates desta campanha (**Fácil**)")
        expect(calls[0]!.userText).toContain("no máximo 3 goblins contra 4 personagens de nível 1")
        await campaigns.updateCampaign(id, { combatDifficulty: "mortal" }, owner)
        await (await import("@/features/maddox/server/reminders")).submitTalk(id, { texto: "Quantos guardas há?" }, player)
        await waitForCampaignIdle(id)
        expect(calls[1]!.userText).not.toContain("Dificuldade dos combates")
        await playersTurn(id, owner, player, 1)
        expect(calls[2]!.userText).toContain("Dificuldade dos combates desta campanha (**Mortal**)")
    })

    it("dificuldade dos combates (DND-42): grau não tático não recebe a linha, mesmo com o valor gravado", async () => {
        const { id, owner } = await narrativeTable({ rigor: "equilibrado", combatDifficulty: "facil" })
        script.push([{ text: "Abertura." }])
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        expect(calls[0]!.userText).not.toContain("Dificuldade dos combates")
    })

    describe("DND-70: XP pendente de combate na tarefa do mestre", () => {
        /** Fichas concluídas para os dois personagens e um combate tático encerrado com a fera fora do catálogo pendente. */
        async function pendingBeast(id: string) {
            const characters = await MaddoxCharacterModel.find({ campaignId: id }).lean()
            for (const character of characters) {
                const sheetId = new mongoose.Types.ObjectId()
                await mongoose.connection.collection("charactersheets").insertOne({ _id: sheetId, slug: `f-${String(sheetId)}`, userId: character.userId, name: character.name, level: 1, experience: 0, createdAt: new Date(), updatedAt: new Date() })
                await MaddoxCharacterModel.updateOne({ _id: character._id }, { $set: { sheetId } })
            }
            const combatId = new mongoose.Types.ObjectId()
            await MaddoxCombatModel.collection.insertOne({
                _id: combatId,
                campaignId: new mongoose.Types.ObjectId(id),
                status: "ended",
                mode: "tactical",
                title: "A besta da estrada sul",
                combatants: [{ name: "A besta da estrada sul", nameKey: "a besta da estrada sul", side: "inimigo", quantity: 1, outcome: "morto", tactical: { defeated: true, stats: { source: "custom", monsterId: null } } }],
                tactical: { characters: characters.map((character) => ({ characterId: String(character._id), name: character.name, left: false })) },
                experienceGranted: true,
                experienceProcessedAt: new Date(),
                experiencePending: { adversaries: [{ name: "A besta da estrada sul", quantity: 1 }], turnNumber: 1, at: new Date() },
                experienceResolved: null,
            })
            return String(combatId)
        }

        it("modo Experiência: a narração e a resposta recebem o combate pendente, com o id, e a resposta oferece grant_experience", async () => {
            const { id, owner, player } = await narrativeTable({ rigor: "rigoroso", progression: "experiencia" })
            const combatId = await pendingBeast(id)
            script.push([{ text: "Abertura." }], [{ text: "A XP da fera sai agora." }])
            await game.startCampaign(id, owner)
            await waitForCampaignIdle(id)
            expect(calls[0]!.userText).toContain('XP PENDENTE do combate "A besta da estrada sul"')
            expect(calls[0]!.userText).toContain(combatId)
            await (await import("@/features/maddox/server/reminders")).submitTalk(id, { texto: "por que não nos deu experiência após o combate?" }, player)
            await waitForCampaignIdle(id)
            expect(calls[1]!.userText).toContain('XP PENDENTE do combate "A besta da estrada sul"')
            expect(calls[1]!.userText).toContain(combatId)
            expect(calls[1]!.userText).toContain("conceda agora e explique a estimativa")
            expect(calls[1]!.toolNames).toContain("grant_experience")
        })

        it("preserva uma única subida de nível quando a atualização da lembrança falha após gravar a fala sem plano", async () => {
            const { id, owner, player } = await narrativeTable({ rigor: "rigoroso", progression: "marco" })
            for (const character of await MaddoxCharacterModel.find({ campaignId: id }).lean()) {
                const sheetId = new mongoose.Types.ObjectId()
                await mongoose.connection.collection("charactersheets").insertOne({ _id: sheetId, slug: `f-${sheetId}`, userId: character.userId, name: character.name, level: 1, experience: 0 })
                await MaddoxCharacterModel.updateOne({ _id: character._id }, { $set: { sheetId } })
            }
            script.push([{ text: "Abertura." }], [{ tools: [{ name: "declare_level_up", input: { motivo: "Farol salvo." } }], text: "A lanterna salva o farol. Vocês chegam ao nível 2." }])
            await game.startCampaign(id, owner)
            await waitForCampaignIdle(id)
            const reminder = await MaddoxCampaignMessageModel.create({ campaignId: id, turnNumber: 1, phase: "players", kind: "reminder",
                characterName: "Lyra", content: "Tenho uma lanterna.", reminder: { status: "pending", jobId: null } })
            const update = MaddoxCampaignMessageModel.updateOne.bind(MaddoxCampaignMessageModel)
            const failure = vi.spyOn(MaddoxCampaignMessageModel, "updateOne").mockImplementation(((filter: Record<string, unknown>, change: { $set?: Record<string, unknown> }, options: never) => {
                if (change.$set?.["reminder.status"]) throw new Error("Falha ao resolver a lembrança")
                return update(filter as never, change as never, options)
            }) as never)
            try { await playersTurn(id, owner, player, 1) } finally { failure.mockRestore() }
            const narration = { campaignId: id, turnNumber: 2, kind: "narration" as const }
            expect(await MaddoxCampaignMessageModel.findOne(narration).select("+pendingReminders").lean()).toMatchObject({
                content: expect.stringContaining("nível 2"), pendingReminders: [{ id: String(reminder._id) }],
            })
            expect((await MaddoxCampaignModel.findById(id).lean())?.turn?.failedAt).toBeInstanceOf(Date)
            await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { "turn.failedAt": new Date(0) } })
            await game.evaluateTurn(new mongoose.Types.ObjectId(id))
            await waitForCampaignIdle(id)
            const campaign = await MaddoxCampaignModel.findById(id).lean()
            expect(campaign?.turn?.phase).toBe("players")
            expect((await MaddoxCampaignMessageModel.findById(reminder._id).lean())?.reminder?.status).toBe("discarded")
            expect(campaign?.progression?.declared).toEqual([expect.objectContaining({ level: 2, reason: "Farol salvo." })])
            expect(campaign?.levelUps).toHaveLength(2)
            expect(new Set(campaign?.levelUps?.map(step => String(step.characterId))).size).toBe(2)
            expect(await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "level-up" })).toBe(1)
            expect(await MaddoxCampaignMessageModel.countDocuments(narration)).toBe(1)
        })

        it("modo Marco: nem a narração nem a resposta recebem a pendência", async () => {
            const { id, owner, player } = await narrativeTable({ rigor: "rigoroso", progression: "marco" })
            await pendingBeast(id)
            script.push([{ text: "Abertura." }], [{ text: "Resposta." }])
            await game.startCampaign(id, owner)
            await waitForCampaignIdle(id)
            await (await import("@/features/maddox/server/reminders")).submitTalk(id, { texto: "e a experiência?" }, player)
            await waitForCampaignIdle(id)
            expect(calls[0]!.userText).not.toContain("XP PENDENTE")
            expect(calls[1]!.userText).not.toContain("XP PENDENTE")
            expect(calls[1]!.toolNames).not.toContain("grant_experience")
        })

        it("só narração (fora do bloco de adversário do combate tático) e resposta, no modo Experiência", async () => {
            const { taskTakesPendingCombatXp } = await import("@/features/maddox/server/narrator-prompt")
            expect(taskTakesPendingCombatXp("experiencia", { kind: "narration" })).toBe(true)
            expect(taskTakesPendingCombatXp("experiencia", { kind: "continuation", tactical: { block: { kind: "character" } } })).toBe(true)
            expect(taskTakesPendingCombatXp("experiencia", { kind: "narration", tactical: { block: { kind: "npc" } } })).toBe(false)
            expect(taskTakesPendingCombatXp("experiencia", { kind: "answer" })).toBe(true)
            expect(taskTakesPendingCombatXp("marco", { kind: "answer" })).toBe(false)
            expect(taskTakesPendingCombatXp(null, { kind: "narration" })).toBe(false)
        })
    })

    it("ferramenta com entrada inválida volta ao modelo como erro e a narração continua", async () => {
        const { id, owner } = await narrativeTable()
        script.push([{ tools: [{ name: "update_character_state", input: { characterName: "Ninguém", currentState: "x" } }], text: "A história começa." }])
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        const narration = await MaddoxCampaignMessageModel.findOne({ campaignId: id, kind: "narration" }).lean()
        expect(narration!.content).toBe("A história começa.")
    })

    it("falha do provedor deixa o turno do mestre com `failed` e nenhuma narração", async () => {
        const { id, owner } = await narrativeTable()
        failNext.value = true
        await game.startCampaign(id, owner)
        await waitForCampaignIdle(id)
        const state = await game.getGameState(id, owner)
        expect(state.turn).toMatchObject({ phase: "master", failed: true })
        expect(await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "narration" })).toBe(0)
    })
})
