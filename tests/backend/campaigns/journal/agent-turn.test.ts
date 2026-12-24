import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { OpexMessage, OpexSession } from "@/lib/db/models/Opex"
import { OTHER_CAMPAIGN_TEXT } from "@/features/opex-agent/history"
import { JOURNAL_REDACTED_TEXT } from "@/features/campaigns/server/journal/agent-refs"

/** Turno real do Agente Opex dentro de uma campanha, pelas rotas do chat (DND-102): só o modelo de IA, o título e o Pusher são simulados. */

const U = vi.hoisted(() => ({ gm: "c00000000000000000000001", A: "c00000000000000000000002" }))
const m = vi.hoisted(() => ({ streamText: vi.fn(), title: vi.fn(async (..._args: unknown[]) => undefined) }))
/** Último passo de cada turno: depois dele nada mais usa o banco. */
const turnDone = vi.hoisted(() => vi.fn())
const PERMISSIONS = vi.hoisted(() => ["campaigns.play", "campaigns.journal.agent"])

vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), streamText: m.streamText }))
vi.mock("@/lib/ai/stream", () => ({
    prepareModel: vi.fn(async () => ({ model: {}, apiKeyId: null, takeStepCost: () => null, dispose: async () => undefined })),
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/db")>()), dbConnect: vi.fn() }))
vi.mock("@/core/database/db", () => ({ default: vi.fn() }))
vi.mock("@/features/opex-agent/server/hub", async (importOriginal) => {
    const hub = await importOriginal<typeof import("@/features/opex-agent/server/hub")>()
    return {
        ...hub,
        takeFollowUp: (sessionId: string) => {
            turnDone(sessionId)
            return hub.takeFollowUp(sessionId)
        },
    }
})
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/opex-agent/server/titler", () => ({ refreshSessionTitle: m.title }))
vi.mock("@/features/auth/server/actor", () => ({
    getActor: async () => ({ id: U.A, name: "Ana", role: "user", permissions: PERMISSIONS }),
    requirePermissionActor: async () => ({ id: U.A, name: "Ana", role: "user", permissions: PERMISSIONS }),
    denyUnlessPermission: async () => null,
}))
vi.mock("@/features/opex-agent/server/scope", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/opex-agent/server/scope")>()),
    loadActor: vi.fn(async (id: string) => ({ id, name: "Ana", role: "user", permissions: PERMISSIONS })),
    reloadScopeActor: vi.fn(async (actor: unknown) => actor),
}))
vi.mock("@/features/opex-agent/server/settings", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/opex-agent/server/settings")>()),
    loadOpexSettings: vi.fn(async () => ({
        settings: { instructions: "", disabledTools: [], confirmationOverrides: {}, toolLoading: "dynamic", files: {}, anonymous: { enabled: false }, main: { provider: "openai", model: "teste", variant: null, temperature: null, maxOutputTokens: null }, title: {} },
    })),
    opexAvailability: vi.fn(async () => ({ available: true, reason: null })),
}))

import { GET as readAuditLog } from "@/app/api/audit-logs/[id]/route"
import { GET as listRoute, POST as createRoute } from "@/app/api/opex/sessions/route"
import { DELETE as deleteRoute, GET as detailRoute, PATCH as patchRoute } from "@/app/api/opex/sessions/[id]/route"
import { POST as messageRoute } from "@/app/api/opex/sessions/[id]/messages/route"
import { GET as streamRoute } from "@/app/api/opex/sessions/[id]/stream/route"
import { opexJournalRefsCampaigns } from "@/lib/db/migrations/opex-journal-refs-campaigns"
import { createSession, deleteSession, updateSession } from "@/features/opex-agent/server/sessions"
import AuditLog from "@/features/perfix/server/audit"

type Tools = Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>
interface TurnOptions {
    tools: Tools
    messages: unknown[]
    abortSignal: AbortSignal
}

let db: MongoMemoryReplSet
let id: string, a: string, clue: string

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
})

beforeEach(async () => {
    vi.clearAllMocks()
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: U.gm }))._id)
    const members = await MemberModel.create([U.gm, U.A].map((userId) => ({ userId, campaignId: id, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })))
    a = String(members[1]!._id)
    const content = { status: null, title: "Pista rubra", body: "O punhal está no poço.", tags: [], relations: [], attachments: [], subject: null, sources: [], timeline: null, search: "pista rubra\no punhal esta no poco." }
    const doc = await JournalEntries.create({ campaignId: id, kind: "reference", draft: content, publication: { ...content, kind: "reference", version: 1, publishedAt: new Date() }, visibility: { mode: "members", memberIds: [a] }, createdBy: U.gm, updatedBy: U.gm, operation: crypto.randomUUID() })
    clue = String(doc._id)
})

const revoke = () => JournalEntries.updateOne({ _id: clue }, { $set: { "visibility.mode": "master", "visibility.memberIds": [] } })

function call(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
    const req = new NextRequest(`http://localhost/api/opex/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json" }, signal })
    const [, session, action] = path.split("/")
    const context = { params: Promise.resolve({ id: session! }) }
    if (!session) return method === "POST" ? createRoute(req, { params: Promise.resolve({}) } as never) : listRoute(req, { params: Promise.resolve({}) } as never)
    if (action === "messages") return messageRoute(req, context)
    if (action === "stream") return streamRoute(req, context)
    return method === "PATCH" ? patchRoute(req, context) : method === "DELETE" ? deleteRoute(req, context) : detailRoute(req, context)
}

async function data(response: Promise<Response>) {
    const res = await response
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBeLessThan(300)
    return json.data
}

/** Um turno do modelo simulado: opcionalmente lê a pista (ou chama outra ferramenta), espera o portão e responde. */
function model(options: { read?: boolean | { toolName: string; input: unknown }; text: string; gate?: Promise<void> }) {
    m.streamText.mockImplementationOnce(({ tools, abortSignal }: TurnOptions) => ({
        fullStream: (async function* () {
            if (options.read) {
                const call = { toolCallId: "t1", ...(options.read === true ? { toolName: "get_campaign_journal_entry", input: { id: clue } } : options.read) }
                yield { type: "tool-call", ...call }
                const output = await tools[call.toolName]!.execute(call.input, { toolCallId: "t1", messages: [], abortSignal })
                yield { type: "tool-result", ...call, output }
            }
            yield { type: "text-delta", text: "Lendo. " }
            await options.gate
            if (abortSignal.aborted) return void (yield { type: "abort" })
            yield { type: "text-delta", text: options.text }
            yield { type: "finish", finishReason: "stop", totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
        })(),
        responseMessages: Promise.resolve([{ role: "assistant", content: options.text }]),
    }))
}

/** Pergunta com a campanha aberta na tela (padrão) ou fora dela (`null`). */
async function ask(sessionId: string, text: string, campaignId: string | null = id) {
    await data(call(`sessions/${sessionId}/messages`, "POST", { text, campaignId }))
}
const settled = (sessionId: string, count: number) =>
    vi.waitFor(async () => {
        expect(await OpexMessage.countDocuments({ sessionId: new mongoose.Types.ObjectId(sessionId) })).toBe(count)
        expect((await OpexSession.findById(sessionId).lean())!.status).not.toBe("running")
        // Cada turno grava duas mensagens (pergunta e resposta).
        expect(turnDone.mock.calls.filter(([done]) => done === sessionId)).toHaveLength(count / 2)
    })

/** Uma conexão de stream aberta, com tudo o que já chegou nela. */
async function listen(session: string, signal: AbortSignal) {
    const reader = (await call(`sessions/${session}/stream`, "GET", undefined, signal)).body!.getReader()
    const seen = { text: "" }
    const done = (async () => {
        for (;;) {
            const chunk = await reader.read()
            if (chunk.done) return
            seen.text += new TextDecoder().decode(chunk.value)
        }
    })()
    return { seen, done }
}

describe("revogação de fonte na conversa", () => {
    it("a reformulação sem nova consulta herda a fonte: some da conversa, da lista e do histórico do modelo", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ read: true, text: "O punhal está no poço." })
        await ask(session, "Qual a pista?")
        await settled(session, 2)
        model({ text: "Em outras palavras: a arma está no poço." })
        await ask(session, "Reformule.")
        await settled(session, 4)
        const last = await OpexMessage.findOne({ sessionId: new mongoose.Types.ObjectId(session) }).sort({ seq: -1 }).lean()
        expect(last!.journalRefs!.entries).toEqual([clue])
        expect((m.title.mock.lastCall![2] as { journalRefs: { entries: string[] } }).journalRefs.entries).toEqual([clue])
        await OpexSession.updateOne({ _id: session }, { $set: { title: "Punhal no poço", titleSource: "auto", summary: "O punhal está no poço.", journalRefs: { campaigns: [id], entries: [clue], notes: [], recordings: [] } } })
        expect(JSON.stringify(await data(call("sessions")))).toContain("Punhal no poço")

        await revoke()
        // A lista vem antes do detalhe: já sai sem o título e o resumo derivados da fonte.
        expect(JSON.stringify(await data(call("sessions")))).not.toMatch(/poço/i)
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages.filter((item: { role: string }) => item.role === "assistant").map((item: { text: string }) => item.text)).toEqual([JOURNAL_REDACTED_TEXT, JOURNAL_REDACTED_TEXT])
        expect(JSON.stringify(detail)).not.toMatch(/poço/i)

        model({ text: "Não encontrei isso no diário da campanha." })
        await ask(session, "E agora?")
        await settled(session, 6)
        expect(JSON.stringify((m.streamText.mock.lastCall![0] as TurnOptions).messages)).not.toMatch(/poço/i)
        // O turno novo não depende da fonte perdida: continua legível.
        expect((await data(call(`sessions/${session}`))).messages.at(-1).text).toContain("Não encontrei isso")
    })

    it("fonte revogada com a geração em andamento: stream e retrato param de entregar e o turno é interrompido", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        let release = () => {}
        model({ read: true, text: "O punhal está no fundo do poço.", gate: new Promise<void>((resolve) => (release = resolve)) })
        await ask(session, "Qual a pista?")
        const abort = new AbortController()
        const first = await listen(session, abort.signal)
        await vi.waitFor(() => expect(first.seen.text).toContain("Lendo."), 8000)

        await revoke()
        // Quem reconecta depois da revogação não recebe o retrato com o resultado da ferramenta.
        const second = await listen(session, abort.signal)
        await vi.waitFor(() => expect(second.seen.text).toContain("snapshot"), 8000)
        expect(second.seen.text).not.toMatch(/poço|Lendo/)
        release()
        await settled(session, 2)
        await vi.waitFor(() => expect(first.seen.text).toContain("turn-end"), 8000)
        expect(first.seen.text).not.toContain("fundo do poço")
        abort.abort()
        await Promise.all([first.done, second.done])
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages[1]).toMatchObject({ status: "interrupted", text: JOURNAL_REDACTED_TEXT })
        expect(JSON.stringify(detail)).not.toMatch(/poço/i)
    })

    it.each([
        ["simples", (target: string) => `O grupo achou [a pista](${target}).`],
        ["com título opcional", (target: string) => `O grupo achou [a pista](${target} "Pista").`],
        ["por referência", (target: string) => `O grupo achou [a pista][p].\n\n[p]: ${target} "Pista"`],
    ])("pista citada só por link %s no corpo de um capítulo público: revogada, some da conversa e do turno seguinte", async (_form, body) => {
        const link = `[a pista](#diario:reference:${clue})`
        const content = { status: null, title: "Capítulo 1", body: body(`#diario:reference:${clue}`), tags: [], relations: [], attachments: [], subject: null, sources: [], timeline: null, search: "capitulo 1" }
        const chapter = await JournalEntries.create({ campaignId: id, kind: "chapter", draft: content, publication: { ...content, kind: "chapter", version: 1, publishedAt: new Date() }, visibility: { mode: "party", memberIds: [] }, createdBy: U.gm, updatedBy: U.gm, operation: crypto.randomUUID() })
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ read: { toolName: "get_campaign_journal_entry", input: { id: String(chapter._id) } }, text: `Veja ${link}.` })
        await ask(session, "O que houve?")
        await settled(session, 2)
        expect((await data(call(`sessions/${session}`))).messages[1].text).toContain(link)

        await revoke()
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages[1].text).toBe(JOURNAL_REDACTED_TEXT)
        expect(JSON.stringify(detail)).not.toContain(clue)
        model({ text: "Certo." })
        await ask(session, "Reformule.")
        await settled(session, 4)
        const sent = JSON.stringify((m.streamText.mock.lastCall![0] as TurnOptions).messages)
        expect(sent).toContain(JOURNAL_REDACTED_TEXT)
        expect(sent).not.toContain(clue)
    })

    it("entrada citada só no texto gerado, sem ferramenta: vira fonte da resposta e some depois da revogação", async () => {
        const link = `[a pista](#diario:reference:${clue})`
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ text: `Veja ${link}.` })
        await ask(session, "Onde procuro?")
        await settled(session, 2)
        const answer = await OpexMessage.findOne({ sessionId: new mongoose.Types.ObjectId(session), role: "assistant" }).lean()
        expect(answer!.journalRefs).toMatchObject({ campaigns: [id], entries: [clue], notes: [], recordings: [] })
        expect((await data(call(`sessions/${session}`))).messages[1].text).toContain(link)

        await revoke()
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages[1].text).toBe(JOURNAL_REDACTED_TEXT)
        expect(JSON.stringify(detail)).not.toContain(clue)
        model({ text: "Certo." })
        await ask(session, "Reformule.")
        await settled(session, 4)
        const sent = JSON.stringify((m.streamText.mock.lastCall![0] as TurnOptions).messages)
        expect(sent).toContain(JOURNAL_REDACTED_TEXT)
        expect(sent).not.toContain(clue)
    })

    it("contagem que dependia de entrada revogada não segue na conexão já aberta", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        let release = () => {}
        model({ read: { toolName: "list_campaign_journal", input: {} }, text: "Você conhece uma referência.", gate: new Promise<void>((resolve) => (release = resolve)) })
        await ask(session, "Quantas referências conheço?")
        const abort = new AbortController()
        const stream = await listen(session, abort.signal)
        await vi.waitFor(() => expect(stream.seen.text).toContain("Lendo."), 8000)
        expect(stream.seen.text).not.toContain("Pista rubra")

        await revoke()
        release()
        await settled(session, 2)
        await vi.waitFor(() => expect(stream.seen.text).toContain("turn-end"), 8000)
        expect(stream.seen.text).not.toContain("Você conhece")
        abort.abort()
        await stream.done
        expect((await data(call(`sessions/${session}`))).messages[1].text).toBe(JOURNAL_REDACTED_TEXT)
    })

    it("renomear durante a limpeza de um título automático preserva o título manual", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        await OpexSession.updateOne({ _id: session }, { $set: { title: "Punhal no poço", titleSource: "auto", summary: "O punhal está no poço.", journalRefs: { campaigns: [id], entries: [clue], notes: [], recordings: [] } } })
        await revoke()
        // A listagem já leu a sessão; a outra aba renomeia logo antes de a limpeza ser gravada.
        const original = OpexSession.updateOne.bind(OpexSession)
        const spy = vi.spyOn(OpexSession, "updateOne").mockImplementationOnce(((...args: Parameters<typeof original>) =>
            OpexSession.findByIdAndUpdate(session, { $set: { title: "Minhas pistas", titleSource: "manual" } }).then(() => original(...args))) as never)
        const list = await data(call("sessions"))
        expect(spy).toHaveBeenCalledTimes(2)
        spy.mockRestore()
        expect(list[0]).toMatchObject({ title: "Minhas pistas", titleSource: "manual", summary: "" })
        expect(await OpexSession.findById(session).lean()).toMatchObject({ title: "Minhas pistas", titleSource: "manual", summary: "", journalRefs: null })
    })

    it("perder o vínculo no meio da resposta que consultou o diário: o resto não é entregue e a resposta sai redigida", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        let release = () => {}
        model({ read: true, text: "Resposta final.", gate: new Promise<void>((resolve) => (release = resolve)) })
        await ask(session, "Qual a pista?")
        const abort = new AbortController()
        const stream = await listen(session, abort.signal)
        await vi.waitFor(() => expect(stream.seen.text).toContain("Lendo."), 8000)
        await MemberModel.updateOne({ _id: a }, { $set: { status: "removed" } })
        release()
        await settled(session, 2)
        abort.abort()
        await stream.done
        expect(stream.seen.text).not.toContain("Resposta final.")
        expect((await data(call(`sessions/${session}`))).messages[1].text).toBe(JOURNAL_REDACTED_TEXT)
    })
})

describe("bloco ocultado de novo", () => {
    const revealed = "A cripta.\n\n> [!revelado:ab12cd34] A carta\n> O punhal está no poço."
    const content = (body: string) => ({ status: null, title: "Cripta", body, tags: [], relations: [], attachments: [], subject: null, sources: [], timeline: null, search: "cripta\na cripta. a carta o punhal esta no poco." })
    let crypt: string
    beforeEach(async () => {
        const doc = await JournalEntries.create({ campaignId: id, kind: "location", draft: content(revealed), publication: { ...content(revealed), kind: "location", version: 1, publishedAt: new Date() }, visibility: { mode: "party", memberIds: [] }, createdBy: U.gm, updatedBy: U.gm, operation: crypto.randomUUID() })
        crypt = String(doc._id)
    })
    /** A entrada continua publicada, só sem o bloco. */
    const hide = () => JournalEntries.updateOne({ _id: crypt }, { $set: { "publication.body": "A cripta.", "publication.search": "cripta\na cripta." } })

    it.each([
        ["abrindo a entrada", () => ({ toolName: "get_campaign_journal_entry", input: { id: crypt } })],
        ["pela busca", () => ({ toolName: "search_campaign_journal", input: { consulta: "punhal" } })],
    ])("a resposta lida %s some da conversa e do histórico do modelo", async (_how, tool) => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ read: tool(), text: "O punhal está no poço." })
        await ask(session, "O que diz a carta?")
        await settled(session, 2)
        expect((await data(call(`sessions/${session}`))).messages[1].text).toContain("poço")

        await hide()
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages[1].text).toBe(JOURNAL_REDACTED_TEXT)
        expect(JSON.stringify(detail)).not.toMatch(/poço/i)
        model({ text: "Certo." })
        await ask(session, "Reformule.")
        await settled(session, 4)
        expect(JSON.stringify((m.streamText.mock.lastCall![0] as TurnOptions).messages)).not.toMatch(/poço/i)
    })

    it.each([
        ["abrindo a entrada", () => ({ toolName: "get_campaign_journal_entry", input: { id: crypt } })],
        ["pela busca", () => ({ toolName: "search_campaign_journal", input: { consulta: "punhal" } })],
    ])("publicar outro texto no mesmo bloco não devolve a resposta lida %s; o mesmo texto devolve", async (_how, tool) => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ read: tool(), text: "O punhal está no poço." })
        await ask(session, "O que diz a carta?")
        await settled(session, 2)
        const answer = async () => (await data(call(`sessions/${session}`))).messages[1].text as string
        const publish = (body: string) => JournalEntries.updateOne({ _id: crypt }, { $set: { "publication.body": body } })

        await hide()
        expect(await answer()).toBe(JOURNAL_REDACTED_TEXT)
        // Outra parte da entrada mudou, mas o bloco voltou igual.
        await publish(revealed.replace("A cripta.", "A cripta fria."))
        expect(await answer()).toContain("poço")

        await publish(revealed.replace("O punhal está no poço.", "O punhal sumiu."))
        expect(await answer()).toBe(JOURNAL_REDACTED_TEXT)
        model({ text: "Certo." })
        await ask(session, "Reformule.")
        await settled(session, 4)
        expect(JSON.stringify((m.streamText.mock.lastCall![0] as TurnOptions).messages)).not.toMatch(/poço/i)
    })

    it("o turno em andamento é interrompido, e quem reconecta não recebe o trecho", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        let release = () => {}
        model({ read: { toolName: "get_campaign_journal_entry", input: { id: crypt } }, text: "O punhal está no poço.", gate: new Promise<void>((resolve) => (release = resolve)) })
        await ask(session, "O que diz a carta?")
        const abort = new AbortController()
        const stream = await listen(session, abort.signal)
        await vi.waitFor(() => expect(stream.seen.text).toContain("Lendo."), 8000)
        const before = stream.seen.text.length
        await hide()
        const second = await listen(session, abort.signal)
        await vi.waitFor(() => expect(second.seen.text).toContain("snapshot"), 8000)
        expect(second.seen.text).not.toMatch(/poço|Lendo/)
        release()
        await settled(session, 2)
        await vi.waitFor(() => expect(stream.seen.text).toContain("turn-end"), 8000)
        expect(stream.seen.text.slice(before)).not.toMatch(/poço/)
        abort.abort()
        await Promise.all([stream.done, second.done])
        expect((await data(call(`sessions/${session}`))).messages[1]).toMatchObject({ status: "interrupted", text: JOURNAL_REDACTED_TEXT })
    })
})

describe("ferramentas do diário conforme a tela", () => {
    const lastTurn = () => m.streamText.mock.lastCall![0] as TurnOptions & { instructions: unknown }
    const names = () => Object.keys(lastTurn().tools)

    it("na campanha o diário vai direto ao modelo; fora dela some, na mesma conversa, e as demais ficam sob demanda", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ read: true, text: "O punhal está no poço." })
        await ask(session, "Qual a pista?")
        await settled(session, 2)
        expect(names()).toEqual(expect.arrayContaining(["search_campaign_journal", "search_catalog", "ferramentas_buscar", "ferramenta_executar"]))
        expect(names()).not.toContain("list_my_sheets")
        expect(JSON.stringify(lastTurn().instructions)).toContain("# Campanha aberta")
        expect((await data(call(`sessions/${session}`))).messages[1].campaignId).toBe(id)

        model({ text: "Certo." })
        await ask(session, "E fora da mesa?", null)
        await settled(session, 4)
        expect(names().filter((name) => name.includes("campaign"))).toEqual([])
        expect(JSON.stringify(lastTurn().instructions)).not.toContain("# Campanha aberta")
        // Fora da campanha, o que foi dito nela não vai ao modelo; na tela a conversa segue inteira (DND-144).
        expect(JSON.stringify(lastTurn().messages)).not.toMatch(/poço|Qual a pista/)
        expect(JSON.stringify(lastTurn().messages)).toContain(OTHER_CAMPAIGN_TEXT)
        expect(JSON.stringify(await data(call(`sessions/${session}`)))).toMatch(/poço/)

        // A redação vale também fora da campanha.
        await revoke()
        expect(JSON.stringify(await data(call(`sessions/${session}`)))).not.toMatch(/poço/i)
    })

    it("campanha de que a pessoa não participa: a conversa segue comum, sem as ferramentas do diário", async () => {
        const foreign = String((await CampaignModel.create({ name: "Alheia", ownerId: U.gm }))._id)
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        model({ text: "Olá." })
        await ask(session, "Oi", foreign)
        await settled(session, 2)
        expect(names().filter((name) => name.includes("campaign"))).toEqual([])
        expect(JSON.stringify(lastTurn().instructions)).not.toContain("Alheia")
        expect((await OpexSession.findById(session).lean())!.campaignId).toBeNull()
    })

    it("conversas da antiga aba do diário ganham a campanha nas fontes e aparecem na lista do agente", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        const refs = { entries: [clue], notes: [], recordings: [] }
        await OpexSession.collection.updateOne({ _id: new mongoose.Types.ObjectId(session) }, { $set: { campaignId: id, journalRefs: refs } })
        await OpexMessage.collection.insertOne({ sessionId: new mongoose.Types.ObjectId(session), seq: 1, role: "assistant", text: "No poço.", parts: [], modelMessages: "[]", journalRefs: refs, createdAt: new Date() })
        await opexJournalRefsCampaigns()
        await opexJournalRefsCampaigns()
        const detail = await data(call(`sessions/${session}`))
        expect(detail.messages[0]).toMatchObject({ text: "No poço.", campaignId: id })
        expect((await OpexSession.findById(session).lean())!.journalRefs!.campaigns).toEqual([id])
        await MemberModel.updateOne({ _id: a }, { $set: { status: "removed" } })
        expect((await data(call(`sessions/${session}`))).messages[0].text).toBe(JOURNAL_REDACTED_TEXT)
    })
})

describe("auditoria das conversas", () => {
    /** O que a API de auditoria devolve sobre a sessão, na ordem em que foi gravado. */
    async function audited(session: string) {
        const logs = await AuditLog.find({ documentId: session }).sort({ _id: 1 }).lean<{ _id: unknown }[]>()
        return Promise.all(logs.map(async ({ _id }) => (await (await readAuditLog(new NextRequest("http://localhost/api/audit-logs/x"), { params: Promise.resolve({ id: String(_id) }) })).json()).data))
    }

    it("criar, arquivar, renomear e excluir pela rota não gravam o título, automático ou manual", async () => {
        const session: string = (await data(call("sessions", "POST", {}))).session.id
        await OpexSession.updateOne({ _id: session }, { $set: { title: "Punhal no poço", titleSource: "auto", summary: "O punhal está no poço.", journalRefs: { campaigns: [id], entries: [clue], notes: [], recordings: [] } } })
        await data(call(`sessions/${session}`, "PATCH", { archived: true }))
        await data(call(`sessions/${session}`, "PATCH", { title: "Segredo do poço" }))
        await data(call(`sessions/${session}`, "DELETE"))

        const logs = await audited(session)
        expect(logs.map((log) => [log.action, log.details])).toEqual([
            ["CRIAR", { depois: { titulo: expect.any(String) } }],
            ["ATUALIZAR", { antes: { campanha: id, arquivada: false }, depois: { campanha: id, arquivada: true, campos: ["archived"] } }],
            ["ATUALIZAR", { antes: { campanha: id, arquivada: true }, depois: { campanha: id, arquivada: true, campos: ["title"] } }],
            ["EXCLUIR", { antes: { campanha: id, mensagens: 0 } }],
        ])
        expect(JSON.stringify(logs)).not.toMatch(/poço/i)
    })

    it("a conversa do Agente Opex fora de campanha segue auditada com o título", async () => {
        const scope = { kind: "user", actor: { id: U.A, name: "Ana", role: "user", permissions: PERMISSIONS } } as unknown as Parameters<typeof createSession>[1]
        const { id: session } = await createSession(U.A, scope)
        await updateSession(session, { title: "Regras de magia" }, U.A, scope)
        await deleteSession(session, U.A, scope)
        expect((await audited(session)).map((log) => log.details)).toEqual([
            { depois: { titulo: expect.any(String) } },
            { antes: { titulo: expect.any(String), arquivada: false }, depois: { titulo: "Regras de magia", arquivada: false } },
            { antes: { titulo: "Regras de magia", mensagens: 0 } },
        ])
    })
})
