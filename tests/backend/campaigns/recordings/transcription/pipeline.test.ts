import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { DomainError } from "@/lib/api/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { events, sessions, people, segments, transcripts, tracks, chunks, lines, edits, indexes, type Recording } from "@/features/campaigns/models/recordings"
import { deployment } from "@/lib/integrations/deployment"
import { holdTranscriptWorker, queueTranscript, recoverTranscripts, sweepTranscripts } from "@/features/campaigns/server/recordings/transcription/worker"
import { readTranscript } from "@/features/campaigns/server/recordings/transcription/queries"
import { attributeLines, editLine, retryTranscript, startTranscript } from "@/features/campaigns/server/recordings/transcription/commands"
import { suggestCharacters } from "@/features/campaigns/server/recordings/transcription/attribution"
import { read } from "@/features/campaigns/server/recordings/queries"
import { collect, outcomes, published } from "../../../telemetry/signals"
import { buildTimeline } from "@/features/campaigns/recordings/transcript-timeline"
import { CHUNKING, planChunks } from "@/features/campaigns/recordings/transcript-chunking"
import type { LinesPage, SearchHit, Transcript } from "@/features/campaigns/recordings/transcript-types"
import type { Detail } from "@/features/campaigns/recordings/types"

const mock = vi.hoisted(() => ({
    notify: vi.fn(),
    allowed: vi.fn(),
    audit: vi.fn(async () => {}),
    transcribe: vi.fn(),
    generate: vi.fn(),
    analyze: vi.fn(),
    download: vi.fn(),
    extract: vi.fn(),
    workspace: vi.fn(),
    auth: vi.fn(),
    settings: {
        transcription: {
            enabled: true,
            provider: "openai" as const,
            model: "whisper-1",
            modo: "dedicado" as const,
            fallbacks: [],
            timeoutSeconds: 10,
            attempts: 2,
            concurrency: 4,
            maxMinutesPerSession: 600,
        },
        attribution: { enabled: true, provider: "gemini" as const, model: "g", agent: null, variant: null, temperature: null, maxOutputTokens: null, instructions: "x" },
    },
}))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: mock.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: mock.notify }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: mock.allowed }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
vi.mock("@/features/livekit/server/config", () => ({ config: async () => ({ instance: deployment("livekit").instance, prefix: "test:" }) }))
vi.mock("@/features/livekit/server/egress", () => ({ client: () => ({}), outputFor: (_: unknown, __: unknown, path: string) => path }))
vi.mock("@/lib/storage/s3", () => ({ storageTarget: () => "s", recordingStorage: async () => ({ remove: vi.fn() }), getFileObject: vi.fn(), headFile: vi.fn() }))
vi.mock("@/features/ai/server/session-transcription", () => ({
    loadSessionTranscription: async () => ({ settings: mock.settings, isDefault: false, updatedAt: null }),
    transcriptionAvailability: async (s: { enabled: boolean }) => ({ available: s.enabled, reason: s.enabled ? null : "Transcrição de sessões está desligada" }),
    attributionAvailability: async (s: { enabled: boolean }) => ({ available: s.enabled, reason: null }),
}))
vi.mock("@/lib/ai/transcribe", () => ({ transcribeAudio: mock.transcribe }))
vi.mock("@/features/perfix/server/access", () => ({ requireAccess: mock.auth }))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: mock.generate }))
vi.mock("@/features/campaigns/server/recordings/transcription/audio", () => ({
    TrackUnavailable: class extends Error {},
    workspace: mock.workspace,
    downloadTrack: mock.download,
    analyze: mock.analyze,
    extract: mock.extract,
}))

const T0 = 1_700_000_000_000
const instance = deployment("livekit").instance
let repl: MongoMemoryReplSet
let campaignId: string, other: string
const m: Record<"a" | "b" | "c", string> = { a: "", b: "", c: "" }
/** Texto por trecho (`segmento:n`); `Error` vira falha do provedor. */
const texts = new Map<string, string | "fail">()
/** Silêncios por segmento (ms relativos). */
const silences = new Map<string, { start: number; end: number }[]>()
const chunkOf = (key: string) => key.split(":").slice(1, 3).join(":")
const op = () => randomUUID()
const json = async <T>(response: Response) => ((await response.json()) as { data: T }).data
const get = (rid: string, path = "", user = "a", campaign = campaignId) => (
    mock.auth.mockResolvedValue({ userId: user, realUserId: user }),
    readTranscript(new Request(`http://localhost/api/campaigns/${campaign}/recordings/${rid}/transcript${path}`), campaign, user, [rid, "transcript", ...path.split("?")[0]!.split("/").filter(Boolean)])
)
const page = async (rid: string, user = "a") => (await json<LinesPage>(await get(rid, "/lines", user))).items
/** Áudio compartilhado de uma borda forçada: a sobreposição para cada lado do corte. */
const SHARED = 2 * CHUNKING.overlap

async function drain(times = 3) {
    for (let i = 0; i < times; i++) await sweepTranscripts({ schedule: false })
}

function session(id: string, over: Partial<Recording> = {}): Recording {
    return {
        _id: id,
        instance,
        campaignId,
        createdBy: "a",
        open: false,
        intervals: [{ start: T0, end: T0 + 300000 }],
        storage: "s",
        days: 30,
        warning: false,
        waiting: false,
        next: Date.now() + 3600000,
        startedAt: T0,
        endedAt: T0 + 300000,
        status: "completed",
        revision: 3,
        visibility: "campaign",
        audioStatus: "available",
        expiresAt: Date.now() + 86400000,
        count: 3,
        duration: 300000,
        ...over,
    }
}
async function track(rid: string, sid: string, member: string, start: number, length: number, quiet: { start: number; end: number }[]) {
    silences.set(sid, quiet)
    await segments().insertOne({ _id: sid, session: rid, member, identity: member, room: "r", sid, interval: 0, requested: start, state: "ready", start, end: start + length, bytes: 100, clean: true })
}

beforeAll(async () => {
    holdTranscriptWorker(true)
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await indexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    texts.clear()
    silences.clear()
    for (const c of [sessions(), people(), segments(), transcripts(), tracks(), chunks(), lines(), edits()]) await c.deleteMany({})
    await mongoose.connection.collection("campaign_characters").deleteMany({})
    await mongoose.connection.collection("campaign_npcs").deleteMany({})
    mock.settings.transcription.enabled = true
    mock.settings.attribution.enabled = true
    mock.settings.transcription.maxMinutesPerSession = 600
    mock.allowed.mockResolvedValue(["a", "b", "c"])
    mock.download.mockImplementation(async (key: string) => key)
    mock.workspace.mockResolvedValue({ dir: "/tmp/opencode/fake", dispose: async () => {} })
    mock.extract.mockImplementation(async (_file: string, _dir: string, range: { start: number; end: number }) => new TextEncoder().encode(`${range.start}-${range.end}`))
    mock.analyze.mockImplementation(async (file: string) => ({ silences: silences.get(file.split("/").at(-1)!.replace(".m4a", "")) ?? [], volume: -20 }))
    mock.transcribe.mockImplementation(async (req: { consumption: { key: string } }) => {
        const text = texts.get(chunkOf(req.consumption.key)) ?? ""
        const choice = { provider: "openai", model: "whisper-1", mode: "dedicado" }
        return text === "fail" ? { ok: false, code: "provider", choice, attempts: 1, durationMs: 1 } : { ok: true, text, segments: null, choice, attempts: 1, durationMs: 1 }
    })
    campaignId = String((await CampaignModel.create({ name: "Mesa", ownerId: "a" }))._id)
    other = String((await CampaignModel.create({ name: "Outra", ownerId: "b" }))._id)
    for (const user of ["a", "b", "c"] as const) {
        const member = await MemberModel.create({ campaignId, userId: user, role: user === "a" ? "owner" : "player", primaryColor: "#abcdef" })
        m[user] = String(member._id)
    }
    await MemberModel.create({ campaignId: other, userId: "b", role: "owner", primaryColor: "#abcdef" })
    await MemberModel.create({ campaignId: other, userId: "a", role: "player", primaryColor: "#abcdef" })
    const chars = mongoose.connection.collection("campaign_characters")
    await chars.insertMany(
        [
            [m.b, "Garrick"],
            [m.c, "Lyra"],
            [m.c, "Brom"],
        ].map(([memberId, name]) => ({ _id: new mongoose.Types.ObjectId(), campaignId, memberId, active: true, createdBy: "a", operation: randomUUID(), sheet: { name } })),
    )
    await mongoose.connection.collection("campaign_npcs").insertOne({
        _id: new mongoose.Types.ObjectId(),
        campaignId,
        active: true,
        instanceNumber: 1,
        createdBy: "a",
        operation: randomUUID(),
        statBlock: { name: "Taverneiro" },
        masterNotes: "SEGREDO: é o vilão",
    })
})

async function seed(rid = "s1", over: Partial<Recording> = {}) {
    const r = session(rid, over)
    await sessions().insertOne(r)
    await people().insertMany(
        (["a", "b", "c"] as const).map((u) => ({ _id: randomUUID(), session: rid, member: m[u], user: u, name: { a: "Mestre Ana", b: "Bia", c: "Caio" }[u], color: "#fff", role: u === "a" ? "owner" : "player", periods: [] })),
    )
    return r
}
/** Sessão do aceite 1: mestre (narração e NPC), jogador de um personagem e jogador de dois, com falas sobrepostas. */
async function scene() {
    const r = await seed()
    await track("s1", "A", m.a, T0, 120000, [
        { start: 10000, end: 40000 },
        { start: 50000, end: 120000 },
    ])
    await track("s1", "B", m.b, T0, 120000, [
        { start: 0, end: 5000 },
        { start: 12000, end: 120000 },
    ])
    await track("s1", "C", m.c, T0 + 20000, 60000, [
        { start: 0, end: 25000 },
        { start: 30000, end: 60000 },
    ])
    texts.set("A:0", "O vento sopra na taverna.")
    texts.set("A:1", "Bem-vindos, forasteiros, disse o taverneiro.")
    texts.set("B:0", "Eu entro na taverna com cautela.")
    texts.set("C:0", "Ação: ataco o lobo.")
    mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
        const key = (label: string) => new RegExp(`^(C\\d+) \\| [^|]+ \\| ${label}$`, "m").exec(prompt)![1]
        const rows = [...prompt.matchAll(/^(L\d+) \|.*\| (.*)$/gm)].map(([, id, text]) => ({
            id,
            candidate: text!.startsWith("O vento") ? key("Narração") : text!.startsWith("Bem-vindos") ? key("Taverneiro") : "C99",
            confidence: 0.9,
        }))
        return { text: JSON.stringify({ lines: rows }) }
    })
    await queueTranscript(r)
    await drain()
    return r
}

describe("aceite 1: faixas sobrepostas, silêncio e NPCs", () => {
    it("transcreve no relógio comum, agrupa falas simultâneas e atribui sem inventar", async () => {
        await scene()
        const status = await json<Transcript>(await get("s1"))
        expect(status).toMatchObject({ status: "done", total: 4, done: 4, failed: 0 })
        const owner = await page("s1")
        expect(owner.map((l) => l.text)).toEqual(["O vento sopra na taverna.", "Eu entro na taverna com cautela.", "Bem-vindos, forasteiros, disse o taverneiro.", "Ação: ataco o lobo."])
        expect(owner.map((l) => l.at)).toEqual([...owner.map((l) => l.at)].sort((x, y) => x - y))
        // Jogador de um só personagem: automático, sem IA.
        expect(owner[1]!.character).toMatchObject({ kind: "character", label: "Garrick" })
        // Mestre: sugestões incertas só para o dono; candidato fora da lista vira desconhecido.
        expect(owner[0]!.suggestion).toMatchObject({ kind: "narration" })
        expect(owner[2]!.suggestion).toMatchObject({ kind: "npc", label: "Taverneiro" })
        expect(owner[3]!.suggestion).toMatchObject({ kind: "unknown" })
        expect(owner[2]!.character).toBeNull()
        // A IA de atribuição nunca recebe notas do mestre nem ficha.
        expect(JSON.stringify(mock.generate.mock.calls)).not.toContain("SEGREDO")
        const detail = await json<Detail>(await read(new Request("http://localhost/"), campaignId, "a", ["s1"]))
        const timeline = buildTimeline(owner, detail)
        const groups = timeline.filter((i) => i.type === "lines")
        expect(groups.map((g) => (g.type === "lines" ? g.lines.length : 0))).toEqual([2, 2])
        expect(timeline.some((i) => i.type === "silence")).toBe(true)

        const player = await page("s1", "b")
        expect(player[1]!.character).toEqual({ kind: "character", label: "Garrick" })
        for (const line of player) {
            expect(line).not.toHaveProperty("machineText")
            expect(line).not.toHaveProperty("suggestion")
            expect(line).not.toHaveProperty("revision")
        }
        expect(player[2]!.character).toBeNull()

        const hits = await json<SearchHit[]>(await get("s1", "/lines?q=acao", "c"))
        expect(hits.map((h) => h.excerpt)).toEqual(["Ação: ataco o lobo."])

        const confirmed = await attributeLines(campaignId, "a", "s1", { operation: op(), lines: [{ id: owner[2]!.id, revision: owner[2]!.revision! }], confirm: true })
        expect(confirmed.lines).toHaveLength(1)
        const after = await page("s1", "b")
        expect(after[2]!.character).toEqual({ kind: "npc", label: "Taverneiro" })
        expect(after[0]!.character).toBeNull()
    })

    it("marca eco entre microfones e ruído típico sem apagar nada", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        await track("s1", "B", m.b, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Rolem a iniciativa agora, por favor.")
        texts.set("B:0", "Rolem a iniciativa agora por favor")
        await track("s1", "C", m.c, T0 + 60000, 30000, [{ start: 10000, end: 30000 }])
        texts.set("C:0", "Legendas pela comunidade Amara.org")
        mock.analyze.mockImplementation(async (file: string) => {
            const sid = file.split("/").at(-1)!.replace(".m4a", "")
            return { silences: silences.get(sid)!, volume: sid === "A" ? -18 : -40 }
        })
        await queueTranscript(r)
        await drain()
        const rows = await page("s1")
        expect(rows).toHaveLength(3)
        expect(rows.find((l) => l.member === m.c)!.uncertain).toEqual(["ruido"])
        expect(rows.find((l) => l.member === m.b)!.uncertain).toContain("eco")
        expect(rows.find((l) => l.member === m.a)!.uncertain).not.toContain("eco")
    })
})

describe("aceite 2: falha parcial, retomada e concorrência", () => {
    async function fourChunks() {
        const r = await seed()
        await track("s1", "A", m.a, T0, 200000, [
            { start: 10000, end: 50000 },
            { start: 60000, end: 100000 },
            { start: 110000, end: 150000 },
            { start: 160000, end: 200000 },
        ])
        texts.set("A:0", "Abram a porta.")
        texts.set("A:1", "Abram a porta.")
        texts.set("A:2", "fail")
        texts.set("A:3", "Fim da cena.")
        mock.settings.attribution.enabled = false
        return r
    }
    const calls = (chunk: string) => mock.transcribe.mock.calls.filter(([req]) => chunkOf(req.consumption.key) === chunk)
    async function retryNow() {
        await chunks().updateMany({}, { $set: { next: 0 } })
        await tracks().updateMany({}, { $set: { next: 0 } })
    }

    it("repete só o trecho com falha, sem cobrar de novo o que concluiu, e preserva a correção", async () => {
        const r = await fourChunks()
        await queueTranscript(r)
        await drain()
        await retryNow()
        await drain()
        const status = await json<Transcript>(await get("s1"))
        expect(status).toMatchObject({ status: "partial", done: 3, failed: 1, failures: [{ code: "provider", count: 1 }] })
        expect(calls("A:2")).toHaveLength(2)
        // O jogador recebe só a mensagem genérica, sem o código.
        const player = await json<Transcript>(await get("s1", "", "b"))
        expect(player).not.toHaveProperty("failures")
        expect(player.message).toBeTruthy()

        const [first] = await page("s1")
        await editLine(campaignId, "a", "s1", first!.id, { operation: op(), revision: first!.revision!, text: "Abram o portão." })

        texts.set("A:2", "Uma sombra passa.")
        const before = mock.transcribe.mock.calls.length
        const t = await transcripts().findOne({ _id: "s1" })
        await retryTranscript(campaignId, "a", "s1", { operation: op(), revision: t!.revision })
        await drain()
        expect(mock.transcribe.mock.calls.length - before).toBe(1)
        expect(calls("A:2")).toHaveLength(3)
        for (const chunk of ["A:0", "A:1", "A:3"]) expect(calls(chunk)).toHaveLength(1)
        const keys = mock.transcribe.mock.calls.map(([req]) => req.consumption.key)
        expect(new Set(keys).size).toBe(keys.length)
        const rows = await page("s1")
        expect(rows.map((l) => l.text)).toEqual(["Abram o portão.", "Abram a porta.", "Uma sombra passa.", "Fim da cena."])
        expect(rows[0]).toMatchObject({ edited: true, machineText: "Abram a porta." })
        expect((await json<Transcript>(await get("s1"))).status).toBe("done")
    })

    it("retoma a faixa com lease vencida após reinício e um único worker grava cada trecho", async () => {
        const r = await fourChunks()
        texts.set("A:2", "Uma sombra passa.")
        await queueTranscript(r)
        // Planejado por um processo que caiu no meio (lease vencida).
        let lost = false
        mock.transcribe.mockImplementationOnce(async (req: { consumption: { key: string } }) => {
            // Outro processo assume a faixa durante a chamada: o gravador obsoleto perde a corrida.
            await tracks().updateOne({ _id: "A" }, { $set: { claim: "outro", until: Date.now() + 60000 } })
            lost = true
            return { ok: true, text: texts.get(chunkOf(req.consumption.key)), segments: null, choice: {}, attempts: 1, durationMs: 1 }
        })
        await sweepTranscripts({ schedule: false })
        expect(lost).toBe(true)
        expect(await lines().countDocuments({ session: "s1" })).toBe(0)
        expect((await chunks().findOne({ _id: "A:0" }))!.state).toBe("pending")
        // "Reinício": a lease do outro processo venceu.
        await tracks().updateOne({ _id: "A" }, { $set: { until: 1 } })
        await Promise.all([sweepTranscripts({ schedule: false }), sweepTranscripts({ schedule: false })])
        await drain()
        const rows = await lines().find({ session: "s1" }).toArray()
        expect(rows).toHaveLength(4)
        expect(new Set(rows.map((l) => l._id)).size).toBe(4)
        expect(calls("A:1")).toHaveLength(1)
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
    })

    it("faixa atrasada entra na fila e gera linhas novas", async () => {
        const r = await fourChunks()
        texts.set("A:2", "Uma sombra passa.")
        await queueTranscript(r)
        await drain()
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
        await track("s1", "L", m.c, T0 + 50000, 20000, [{ start: 5000, end: 20000 }])
        texts.set("L:0", "Cheguei atrasado.")
        expect(await queueTranscript(r)).toBe(true)
        await drain()
        expect((await page("s1")).map((l) => l.text)).toContain("Cheguei atrasado.")
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
    })

    it("respeita o limite de minutos da sessão e marca o resto como pulado", async () => {
        mock.settings.transcription.maxMinutesPerSession = 1
        mock.settings.attribution.enabled = false
        const r = await seed()
        // Três falas de 25 s: a terceira passa de 1 minuto.
        await track("s1", "A", m.a, T0, 120000, [
            { start: 25000, end: 40000 },
            { start: 65000, end: 80000 },
            { start: 105000, end: 120000 },
        ])
        for (const n of [0, 1, 2]) texts.set(`A:${n}`, `Fala ${n}.`)
        await queueTranscript(r)
        await drain()
        const status = await json<Transcript>(await get("s1"))
        expect(status).toMatchObject({ status: "limit", done: 2, skipped: 1 })
        expect(mock.transcribe).toHaveBeenCalledTimes(2)
    })
})

describe("aceite 3: áudio expirado e acesso", () => {
    it("a transcrição continua legível após o áudio expirar e os trechos pendentes viram expirados", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 60000, [
            { start: 10000, end: 30000 },
            { start: 40000, end: 60000 },
        ])
        texts.set("A:0", "Primeira fala.")
        texts.set("A:1", "fail")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        await drain(1)
        await sessions().updateOne({ _id: "s1" }, { $set: { audioStatus: "expired" } })
        await chunks().updateMany({}, { $set: { next: 0 } })
        await tracks().updateMany({}, { $set: { next: 0 } })
        await drain()
        expect((await chunks().findOne({ _id: "A:1" }))!.state).toBe("expired")
        expect((await json<Transcript>(await get("s1"))).status).toBe("partial")
        expect((await page("s1", "b")).map((l) => l.text)).toEqual(["Primeira fala."])
        // O áudio do trecho não é mais servido.
        await expect(read(new Request("http://localhost/"), campaignId, "b", ["s1", "segments", "A", "audio"])).rejects.toMatchObject({ status: 404 })
    })

    it("nega quem não é membro, membro de sessão privada, depois de tornar privada e outra campanha", async () => {
        await seed()
        await seed("s2", { visibility: "owner" })
        await expect(get("s1", "", "z")).rejects.toMatchObject({ status: 404 })
        await expect(get("s2", "", "b")).rejects.toMatchObject({ status: 404 })
        expect((await get("s2")).status).toBe(200)
        await sessions().updateOne({ _id: "s1" }, { $set: { visibility: "owner" } })
        await expect(get("s1", "/lines", "b")).rejects.toMatchObject({ status: 404 })
        await expect(get("s1", "", "a", other)).rejects.toMatchObject({ status: 404 })
        await expect(get("s2", "/lines/x/history", "b")).rejects.toMatchObject({ status: 404 })
    })
})

describe("correções, permissões e avisos", () => {
    async function ready() {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        await track("s1", "B", m.b, T0 + 40000, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Fala do mestre.")
        texts.set("B:0", "Fala do mestre.")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        await drain()
        return page("s1")
    }
    it("recusa quem não é dono, revisão desatualizada e repete a operação sem duplicar o histórico", async () => {
        const [line, twin] = await ready()
        await expect(editLine(campaignId, "b", "s1", line!.id, { operation: op(), revision: line!.revision!, text: "x" })).rejects.toBeInstanceOf(DomainError)
        await expect(attributeLines(campaignId, "b", "s1", { operation: op(), lines: [{ id: line!.id, revision: 1 }], character: { kind: "narration" } })).rejects.toMatchObject({ status: 403 })
        const operation = op()
        const input = { operation, revision: line!.revision!, text: "Fala corrigida.", speaker: m.a, character: { kind: "narration" as const } }
        const first = await editLine(campaignId, "a", "s1", line!.id, input)
        const again = await editLine(campaignId, "a", "s1", line!.id, input)
        expect(again).toEqual(first)
        expect(await edits().countDocuments({ line: line!.id })).toBe(1)
        await expect(editLine(campaignId, "a", "s1", line!.id, { operation: op(), revision: line!.revision!, text: "y" })).rejects.toMatchObject({ status: 409 })
        const history = await json<{ changes: { field: string }[] }[]>(await get("s1", `/lines/${line!.id}/history`))
        expect(history[0]!.changes.map((c) => c.field)).toEqual(["text", "character"])
        // Nenhuma substituição global: a outra linha com o mesmo texto não muda.
        const rows = await page("s1")
        expect(rows.find((l) => l.id === twin!.id)!.text).toBe("Fala do mestre.")
        expect(rows.find((l) => l.id === line!.id)).toMatchObject({ text: "Fala corrigida.", character: { kind: "narration" }, machineText: "Fala do mestre." })
        // A auditoria leva só ids e nomes de campos.
        expect(JSON.stringify(mock.audit.mock.calls)).not.toContain("Fala corrigida")
    })

    it("avisa o público certo só com campanha e revisão", async () => {
        await ready()
        for (const [channels, event, payload] of mock.notify.mock.calls) {
            // O fim da transcrição também avisa a análise (DND-103), só com ids.
            expect(Object.keys(payload).sort()).toEqual(event === "campaigns.analysis.changed" ? ["campaignId", "recordingId"] : ["campaignId", "revision"])
            expect(channels.length).toBeGreaterThan(0)
        }
        mock.notify.mockClear()
        await sessions().updateOne({ _id: "s1" }, { $set: { visibility: "owner" } })
        const [line] = await page("s1")
        await editLine(campaignId, "a", "s1", line!.id, { operation: op(), revision: line!.revision!, text: "Privada." })
        const audiences = mock.notify.mock.calls.map(([channels]) => channels as string[])
        expect(audiences.flat().every((ch) => ch.includes("a"))).toBe(true)
        expect(audiences.flat()).toHaveLength(1)
    })

    it("iniciar exige agente disponível; desligado, a sessão fica como transcrição desligada", async () => {
        mock.settings.transcription.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        await queueTranscript(r)
        expect((await json<Transcript>(await get("s1"))).status).toBe("disabled")
        await expect(startTranscript(campaignId, "a", "s1", { operation: op(), revision: 1 })).rejects.toMatchObject({ status: 409 })
        mock.settings.transcription.enabled = true
        texts.set("A:0", "Agora sim.")
        await startTranscript(campaignId, "a", "s1", { operation: op(), revision: 1 })
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Agora sim."])
    })
})

describe("revisão adversarial: retomada, concorrência e bordas", () => {
    it("reconcilia na recuperação a sessão publicada cuja fila não chegou a ser gravada", async () => {
        const r = await seed("s1", { transcribe: "pendente" })
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Depois da queda.")
        mock.settings.attribution.enabled = false
        expect(await transcripts().findOne({ _id: r._id })).toBeNull()
        await recoverTranscripts()
        expect((await sessions().findOne({ _id: "s1" }))!.transcribe).toBeUndefined()
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Depois da queda."])
    })

    it("faixa que entra enquanto a conclusão sugere personagens não fica fora da fila", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Abram os portões.")
        texts.set("L:0", "Cheguei no meio da conclusão.")
        let late = false
        mock.generate.mockImplementation(async () => {
            if (!late) {
                late = true
                // A T17 recupera outra faixa durante a passada de atribuição.
                await track("s1", "L", m.b, T0 + 40000, 20000, [{ start: 5000, end: 20000 }])
                await queueTranscript(r)
            }
            return { text: JSON.stringify({ lines: [] }) }
        })
        await queueTranscript(r)
        await drain(4)
        expect(late).toBe(true)
        expect((await tracks().findOne({ _id: "L" }))!.state).toBe("done")
        expect((await page("s1")).map((l) => l.text)).toEqual(["Abram os portões.", "Cheguei no meio da conclusão."])
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
    })

    it("corte forçado sem marcação de tempo grava a fala da sobreposição uma vez só", async () => {
        const r = await seed()
        // 90 s de fala contínua: três trechos com corte forçado.
        await track("s1", "A", m.a, T0, 90000, [])
        texts.set("A:0", "Era uma vez um dragão que dormia sobre o ouro")
        texts.set("A:1", "dormia sobre o ouro até que três heróis chegaram à caverna")
        texts.set("A:2", "chegaram à caverna em silêncio.")
        // O recorte compartilhado de cada borda, transcrito à parte, prova o que foi dito uma vez só.
        texts.set("A:0-1", "ormia sobre o ouro")
        texts.set("A:1-2", "chegaram à caverna")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        await drain()
        const rows = await page("s1")
        expect(rows.map((l) => l.text).join(" ")).toBe("Era uma vez um dragão que dormia sobre o ouro até que três heróis chegaram à caverna em silêncio.")
        // O original da máquina de cada linha é o texto já reconciliado; nada inventado.
        expect(rows.every((l) => l.uncertain.includes("corte"))).toBe(true)
        // O recorte é uma chamada à parte, com chave de consumo própria.
        const keys = mock.transcribe.mock.calls.map(([req]) => chunkOf(req.consumption.key))
        expect(keys.filter((k) => k === "A:0-1")).toHaveLength(1)
        expect(keys.filter((k) => k === "A:1-2")).toHaveLength(1)
        // Cada recorte entra no limite da sessão, além dos trechos.
        const all = await chunks().find({ session: "s1" }).toArray()
        expect((await transcripts().findOne({ _id: "s1" }))!.spoken).toBe(all.reduce((sum, c) => sum + c.end - c.start, 0) + 2 * SHARED)
    })

    it("sem saldo no limite da sessão, o recorte da borda não vai ao provedor e a borda fica marcada", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 90000, [])
        // Só a segunda borda tem repetição: o recorte dela seria pedido depois de os três trechos esgotarem o limite.
        texts.set("A:0", "Então, chegamos")
        texts.set("A:1", "aqui e agora vamos")
        texts.set("A:2", "vamos embora.")
        texts.set("A:1-2", "vamos")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        // O limite cabe só os três trechos, sem os recortes.
        const windows = planChunks([{ start: 0, end: 90000 }], 90000).reduce((sum, c) => sum + c.end - c.start, 0)
        mock.settings.transcription.maxMinutesPerSession = windows / 60000
        await drain()
        const all = await chunks().find({ session: "s1" }).toArray()
        expect(all.map((c) => c.state)).toEqual(["done", "done", "done"])
        const limit = mock.settings.transcription.maxMinutesPerSession * 60000
        expect(all.reduce((sum, c) => sum + c.end - c.start, 0)).toBe(limit)
        expect((await transcripts().findOne({ _id: "s1" }))!.spoken).toBe(limit)
        const keys = mock.transcribe.mock.calls.map(([req]) => chunkOf(req.consumption.key))
        expect(keys.filter((k) => k.includes("-"))).toEqual([])
        const rows = await page("s1")
        expect(rows.map((l) => l.text)).toEqual(["Então, chegamos", "aqui e agora vamos", "vamos embora."])
        expect(rows.every((l) => l.uncertain.includes("corte"))).toBe(true)
    })

    it("recorte que falha no FFmpeg não consome o limite dos trechos principais", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 90000, [])
        texts.set("A:0", "Então, agora")
        texts.set("A:1", "agora vamos")
        texts.set("A:2", "E seguimos.")
        texts.set("A:0-1", "agora")
        mock.settings.attribution.enabled = false
        // A extração do recorte compartilhado (só ele tem a duração da sobreposição) falha; a dos trechos funciona.
        const real = mock.extract.getMockImplementation()!
        mock.extract.mockImplementation(async (file: string, dir: string, range: { start: number; end: number }) => {
            if (range.end - range.start === SHARED) throw new Error("ffmpeg")
            return real(file, dir, range)
        })
        await queueTranscript(r)
        // Os três trechos cabem no limite só sem a reserva do recorte.
        const windows = planChunks([{ start: 0, end: 90000 }], 90000).reduce((sum, c) => sum + c.end - c.start, 0)
        mock.settings.transcription.maxMinutesPerSession = windows / 60000
        await drain()
        const all = await chunks().find({ session: "s1" }).toArray()
        expect(all.map((c) => c.state)).toEqual(["done", "done", "done"])
        expect((await transcripts().findOne({ _id: "s1" }))!.spoken).toBe(windows)
        expect((await tracks().findOne({ _id: "A" }))!.bridges ?? []).toEqual([])
        const keys = mock.transcribe.mock.calls.map(([req]) => chunkOf(req.consumption.key))
        expect(keys.filter((k) => k.includes("-"))).toEqual([])
        const rows = await page("s1")
        expect(rows.map((l) => l.text)).toEqual(["Então, agora", "agora vamos", "E seguimos."])
        expect(rows.every((l) => l.uncertain.includes("corte"))).toBe(true)
    })

    it("repetir a borda depois de uma queda não soma o recorte duas vezes no limite", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 90000, [])
        texts.set("A:0", "Então, agora")
        texts.set("A:1", "agora vamos.")
        texts.set("A:2", "E seguimos.")
        texts.set("A:0-1", "o agora")
        mock.settings.attribution.enabled = false
        const real = mock.transcribe.getMockImplementation()!
        let crashed = false
        mock.transcribe.mockImplementation(async (req: { consumption: { key: string } }) => {
            if (!crashed && chunkOf(req.consumption.key) === "A:0-1") {
                crashed = true
                throw new Error("queda")
            }
            return real(req)
        })
        await queueTranscript(r)
        await drain(1)
        expect(crashed).toBe(true)
        await tracks().updateMany({}, { $set: { next: 0 } })
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Então, agora", "vamos.", "E seguimos."])
        const all = await chunks().find({ session: "s1" }).toArray()
        expect((await transcripts().findOne({ _id: "s1" }))!.spoken).toBe(all.reduce((sum, c) => sum + c.end - c.start, 0) + SHARED)
        expect((await tracks().findOne({ _id: "A" }))!.bridges).toEqual(["0-1"])
    })

    it("corte forçado sem marcação de tempo e recorte que falha preserva a borda inteira, sem falhar o trecho", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 90000, [])
        texts.set("A:0", "Então, agora")
        texts.set("A:1", "agora vamos.")
        texts.set("A:2", "E seguimos.")
        texts.set("A:0-1", "fail")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Então, agora", "agora vamos.", "E seguimos."])
        expect((await chunks().find({}).toArray()).every((c) => c.state === "done")).toBe(true)
    })

    it("queda no meio de 'Tentar de novo' não prende a sessão e a mesma operação pode ser repetida", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 60000, [
            { start: 10000, end: 30000 },
            { start: 40000, end: 60000 },
        ])
        texts.set("A:0", "Primeira.")
        texts.set("A:1", "fail")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        await drain()
        await chunks().updateMany({}, { $set: { next: 0 } })
        await tracks().updateMany({}, { $set: { next: 0 } })
        await drain()
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("partial")
        texts.set("A:1", "Segunda.")
        const col = tracks()
        const crash = vi.spyOn(col, "updateMany").mockRejectedValueOnce(new Error("queda"))
        const input = { operation: op(), revision: (await transcripts().findOne({ _id: "s1" }))!.revision }
        await expect(retryTranscript(campaignId, "a", "s1", input)).rejects.toThrow("queda")
        crash.mockRestore()
        // Nada mudou pela metade: o trecho segue com falha e a sessão continua oferecendo "Tentar de novo".
        expect((await chunks().findOne({ _id: "A:1" }))!.state).toBe("failed")
        expect((await json<Transcript>(await get("s1"))).failed).toBe(1)
        await retryTranscript(campaignId, "a", "s1", input)
        // Repetir a operação já aplicada devolve o mesmo resultado, sem nova transição.
        expect(await retryTranscript(campaignId, "a", "s1", input)).toEqual({ revision: (await transcripts().findOne({ _id: "s1" }))!.revision })
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Primeira.", "Segunda."])
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
    })

    it("retomada depois de queda na reserva não conta duas vezes os minutos do trecho", async () => {
        // Três falas de 15 s cabem em 1 minuto; reservar uma delas duas vezes passaria do limite.
        mock.settings.transcription.maxMinutesPerSession = 1
        mock.settings.attribution.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 90000, [
            { start: 15000, end: 30000 },
            { start: 45000, end: 60000 },
            { start: 75000, end: 90000 },
        ])
        for (const n of [0, 1, 2]) texts.set(`A:${n}`, `Fala ${n}.`)
        const col = transcripts()
        const real = col.updateOne.bind(col)
        let crashed = false
        const spy = vi.spyOn(col, "updateOne").mockImplementation(((filter: Record<string, unknown>, ...rest: unknown[]) => {
            if (!crashed && "spoken" in filter) {
                crashed = true
                return Promise.reject(new Error("queda"))
            }
            return (real as (...a: unknown[]) => unknown)(filter, ...rest)
        }) as unknown as typeof col.updateOne)
        try {
            await queueTranscript(r)
            await drain(1)
        } finally {
            spy.mockRestore()
        }
        expect(crashed).toBe(true)
        expect((await chunks().findOne({ _id: "A:0" }))!.counted).toBeUndefined()
        await tracks().updateMany({}, { $set: { next: 0 } })
        await drain()
        const all = await chunks().find({ session: "s1" }).toArray()
        expect(all.map((c) => c.state)).toEqual(["done", "done", "done"])
        expect((await transcripts().findOne({ _id: "s1" }))!.spoken).toBe(all.reduce((sum, c) => sum + c.end - c.start, 0))
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
    })

    it("FFmpeg falhando num trecho já planejado expõe a falha em vez de repetir para sempre", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Fala.")
        mock.settings.attribution.enabled = false
        mock.extract.mockRejectedValue(new Error("ffmpeg"))
        await queueTranscript(r)
        for (let i = 0; i < 4; i++) {
            await chunks().updateMany({}, { $set: { next: 0 } })
            await tracks().updateMany({}, { $set: { next: 0 } })
            await drain(1)
        }
        expect(await chunks().findOne({ _id: "A:0" })).toMatchObject({ state: "failed", code: "audio", attempts: 2 })
        const status = await json<Transcript>(await get("s1"))
        expect(status).toMatchObject({ status: "failed", failed: 1, failures: [{ code: "audio", count: 1 }] })
        expect(mock.transcribe).not.toHaveBeenCalled()
        mock.extract.mockResolvedValue(new Uint8Array([1]))
        await retryTranscript(campaignId, "a", "s1", { operation: op(), revision: status.revision })
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Fala."])
    })

    it("sem diretório temporário, a faixa libera a posse e conta a tentativa", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Fala.")
        mock.settings.attribution.enabled = false
        mock.workspace.mockRejectedValueOnce(new Error("disco cheio"))
        await queueTranscript(r)
        await drain(1)
        const t = await tracks().findOne({ _id: "A" })
        expect(t).toMatchObject({ state: "pending", attempts: 1 })
        expect(t!.claim).toBeUndefined()
        expect(t!.until).toBeUndefined()
        await tracks().updateMany({}, { $set: { next: 0 } })
        await drain()
        expect((await page("s1")).map((l) => l.text)).toEqual(["Fala."])
    })

    it("o ▶ segue a faixa de origem depois que o mestre corrige o falante", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Na verdade fui eu.")
        mock.settings.attribution.enabled = false
        await queueTranscript(r)
        await drain()
        const [line] = await page("s1")
        await editLine(campaignId, "a", "s1", line!.id, { operation: op(), revision: line!.revision!, speaker: m.b })
        const [seen] = await page("s1", "b")
        expect(seen).toMatchObject({ member: m.b, track: "A" })
    })

    it("revalida vínculo e permissão antes de devolver as falas", async () => {
        await seed()
        await lines().insertOne({ _id: "A:0:0", session: "s1", chunk: "A:0", member: m.a, at: T0, end: T0 + 1000, machine: { text: "Segredo da mesa." }, uncertain: [], search: "segredo da mesa.", attributed: false, revision: 1 })
        expect(await page("s1", "b")).toHaveLength(1)
        // O mestre remove o jogador entre a consulta das linhas e a resposta.
        const request = get("s1", "/lines", "b")
        mock.auth.mockImplementationOnce(async () => {
            await MemberModel.deleteOne({ campaignId, userId: "b" })
            return { userId: "b", realUserId: "b" }
        })
        await expect(request).rejects.toBeInstanceOf(DomainError)
        // Sem `campaigns.play` ou com identidade simulada, nada sai.
        mock.auth.mockResolvedValue({ userId: "a", realUserId: "c" })
        await expect(readTranscript(new Request("http://localhost/"), campaignId, "a", ["s1", "transcript", "lines"])).rejects.toBeInstanceOf(DomainError)
        mock.auth.mockRejectedValue(new DomainError(403, "Sem permissão."))
        await expect(readTranscript(new Request("http://localhost/"), campaignId, "a", ["s1", "transcript", "lines"])).rejects.toBeInstanceOf(DomainError)
    })

    it("abre a janela de falas em volta de um horário do player", async () => {
        await seed()
        await lines().insertMany(
            Array.from({ length: 10 }, (_, k) => ({
                _id: `A:${k}:0`,
                session: "s1",
                chunk: `A:${k}`,
                member: m.a,
                at: T0 + k * 10000,
                end: T0 + k * 10000 + 5000,
                machine: { text: `Fala ${k}.` },
                uncertain: [],
                search: `fala ${k}.`,
                attributed: false,
                revision: 1,
            })),
        )
        const window = await json<LinesPage>(await get("s1", `/lines?at=${T0 + 72000}&limit=4`))
        expect(window.items.map((l) => l.text)).toEqual(["Fala 5.", "Fala 6.", "Fala 7.", "Fala 8."])
        expect(window.previous).not.toBeNull()
        expect(window.next).not.toBeNull()
    })
})

describe("revisão adversarial 2: fila, falha da faixa e repetição", () => {
    it("queda depois de gravar a faixa tardia e antes de reabrir a transcrição não abandona a faixa", async () => {
        mock.settings.attribution.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Primeira faixa.")
        await queueTranscript(r)
        await drain()
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
        // A T17 recupera uma faixa tardia e grava a pendência junto com o áudio pronto.
        await track("s1", "L", m.b, T0 + 40000, 20000, [{ start: 5000, end: 20000 }])
        texts.set("L:0", "Faixa tardia.")
        await sessions().updateOne({ _id: "s1" }, { $set: { transcribe: "p1" } })
        const late = (await sessions().findOne({ _id: "s1" }))!
        const col = transcripts()
        const crash = vi.spyOn(col, "findOneAndUpdate").mockRejectedValueOnce(new Error("queda"))
        await expect(queueTranscript(late)).rejects.toThrow("queda")
        crash.mockRestore()
        // Nada pela metade: a faixa não ficou criada numa transcrição concluída, e a pendência continua gravada.
        expect(await tracks().findOne({ _id: "L" })).toBeNull()
        expect((await sessions().findOne({ _id: "s1" }))!.transcribe).toBe("p1")
        await recoverTranscripts()
        await drain()
        expect((await tracks().findOne({ _id: "L" }))!.state).toBe("done")
        expect((await page("s1")).map((l) => l.text)).toEqual(["Primeira faixa.", "Faixa tardia."])
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("done")
    })

    it("faixa aberta já existente numa transcrição concluída reabre a fila na repetição", async () => {
        mock.settings.attribution.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Primeira faixa.")
        await queueTranscript(r)
        await drain()
        await track("s1", "L", m.b, T0 + 40000, 20000, [{ start: 5000, end: 20000 }])
        texts.set("L:0", "Faixa tardia.")
        // Estado deixado por uma versão anterior: a faixa entrou, a transcrição seguiu concluída.
        await tracks().insertOne({ _id: "L", instance, session: "s1", member: m.b, state: "pending", attempts: 0, next: 0 })
        expect(await queueTranscript(r)).toBe(true)
        expect((await transcripts().findOne({ _id: "s1" }))!.status).toBe("queued")
        await drain()
        expect((await tracks().findOne({ _id: "L" }))!.state).toBe("done")
    })

    it("queda ao encerrar a falha da faixa não deixa trecho pendente numa faixa terminal", async () => {
        mock.settings.attribution.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 60000, [
            { start: 10000, end: 30000 },
            { start: 40000, end: 60000 },
        ])
        texts.set("A:0", "Primeira.")
        texts.set("A:1", "fail")
        await queueTranscript(r)
        await drain(1)
        expect((await tracks().findOne({ _id: "A" }))!.state).toBe("planned")
        // O download da faixa já planejada passa a falhar.
        mock.download.mockRejectedValue(new Error("s3"))
        const again = async () => {
            await chunks().updateMany({}, { $set: { next: 0 } })
            await tracks().updateMany({}, { $set: { next: 0 } })
            await drain(1)
        }
        await again()
        expect((await tracks().findOne({ _id: "A" }))!.attempts).toBe(1)
        await chunks().updateMany({}, { $set: { next: 0 } })
        await tracks().updateMany({}, { $set: { next: 0 } })
        const col = chunks()
        const crash = vi.spyOn(col, "updateMany").mockRejectedValueOnce(new Error("queda"))
        await drain(1)
        expect(crash).toHaveBeenCalled()
        crash.mockRestore()
        // A transação inteira desfez: a faixa segue aberta e será reivindicada de novo.
        expect(await tracks().findOne({ _id: "A" })).toMatchObject({ state: "planned", attempts: 1 })
        expect((await transcripts().findOne({ _id: "s1" }))!.status).not.toBe("done")
        await again()
        expect(await tracks().findOne({ _id: "A" })).toMatchObject({ state: "partial", attempts: 2 })
        expect(await chunks().findOne({ _id: "A:1" })).toMatchObject({ state: "failed", attempts: 2, code: "audio" })
        const partial = await tracks().find({ session: "s1", state: { $in: ["partial", "done", "expired", "skipped"] } }).toArray()
        for (const t of partial) expect(await chunks().countDocuments({ segment: t._id, $or: [{ state: "pending" }, { state: "failed", attempts: { $lt: 2 } }] })).toBe(0)
        const status = await json<Transcript>(await get("s1"))
        expect(status).toMatchObject({ status: "partial", failed: 1 })
    })

    it("repetir um 'Tentar de novo' já registrado devolve o resultado mesmo com o agente desligado ou o áudio expirado", async () => {
        mock.settings.attribution.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 60000, [
            { start: 10000, end: 30000 },
            { start: 40000, end: 60000 },
        ])
        texts.set("A:0", "Primeira.")
        texts.set("A:1", "fail")
        await queueTranscript(r)
        await drain()
        await chunks().updateMany({}, { $set: { next: 0 } })
        await tracks().updateMany({}, { $set: { next: 0 } })
        await drain()
        const input = { operation: op(), revision: (await transcripts().findOne({ _id: "s1" }))!.revision }
        const first = await retryTranscript(campaignId, "a", "s1", input)
        mock.settings.transcription.enabled = false
        expect(await retryTranscript(campaignId, "a", "s1", input)).toEqual(first)
        await sessions().updateOne({ _id: "s1" }, { $set: { audioStatus: "expired", expiresAt: Date.now() - 1000 } })
        expect(await retryTranscript(campaignId, "a", "s1", input)).toEqual(first)
        // Uma operação nova continua sujeita às condições atuais.
        await expect(retryTranscript(campaignId, "a", "s1", { operation: op(), revision: first.revision })).rejects.toBeInstanceOf(DomainError)
    })
})

describe("DND-108: correções e medição", () => {
    it("repetir \"Transcrever sessão\" devolve a primeira resposta, e outro pedido é conflito", async () => {
        mock.settings.transcription.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        await queueTranscript(r)
        mock.settings.transcription.enabled = true
        const input = { operation: op(), revision: 1 }
        const [first, second] = await Promise.all([startTranscript(campaignId, "a", "s1", input), startTranscript(campaignId, "a", "s1", input)])
        expect(second).toEqual(first)
        expect(await startTranscript(campaignId, "a", "s1", input)).toEqual(first)
        expect(await events().countDocuments({ campaignId, kind: "transcript-start" })).toBe(1)
        await expect(startTranscript(campaignId, "a", "s1", { operation: op(), revision: 1 })).rejects.toMatchObject({ status: 409 })
    })

    it("falhar ao gravar só o horário de início não prende a faixa: ela é transcrita na mesma passada", async () => {
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "Segue o jogo.")
        await queueTranscript(r)
        const collection = mongoose.mongo.Collection.prototype,
            update = collection.updateOne
        const failing = vi.spyOn(collection, "updateOne").mockImplementation(function (this: typeof collection, ...args: Parameters<typeof update>) {
            const change = args[1] as { $set?: object }
            return change.$set && Object.keys(change.$set).join() === "startedAt" ? Promise.reject(new Error("queda")) : update.apply(this, args)
        } as typeof update)
        try {
            await drain()
        } finally {
            failing.mockRestore()
        }
        expect((await page("s1")).map((l) => l.text)).toEqual(["Segue o jogo."])
        const done = await transcripts().findOne({ _id: "s1" })
        expect(done).toMatchObject({ status: "done" })
        expect(done!.startedAt).toBeUndefined()
        expect(await tracks().findOne({ session: "s1", claim: { $exists: true } })).toBeNull()
    })

    it.each([
        ["outra revisão", { status: "limit", revision: 2 }],
        ["outro estado", { status: "done", revision: 1 }],
    ] as const)("uma mudança entre a leitura e a fila recusa o pedido sem alterar nada: %s", async (_, change) => {
        mock.settings.transcription.enabled = false
        const r = await seed()
        await queueTranscript(r)
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        mock.settings.transcription.enabled = true
        const transaction = mongoose.connection.transaction.bind(mongoose.connection)
        const between = vi.spyOn(mongoose.connection, "transaction").mockImplementationOnce(async (...args: Parameters<typeof transaction>) => {
            await transcripts().updateOne({ _id: "s1" }, { $set: change })
            return transaction(...args)
        })
        try {
            await expect(startTranscript(campaignId, "a", "s1", { operation: op(), revision: 1 })).rejects.toMatchObject({ status: 409 })
        } finally {
            between.mockRestore()
        }
        expect(await transcripts().findOne({ _id: "s1" })).toMatchObject(change)
        expect(await tracks().countDocuments({ session: "s1" })).toBe(0)
        expect(await events().countDocuments({ campaignId, kind: "transcript-start" })).toBe(0)
    })

    it("entrar na fila sozinha, transcrever a pedido e tentar de novo são contados separados, e a repetição não conta", async () => {
        collect()
        const gained = () => ["queue", "start", "retry", "finish"].map((name) => outcomes(`transcript.${name}`))
        const [queue, start, retry, finish] = gained()
        const plus = (before: Record<string, number>, over: Record<string, number>) => ({ ...before, ...Object.fromEntries(Object.entries(over).map(([key, value]) => [key, (before[key] ?? 0) + value])) })
        mock.settings.transcription.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        await queueTranscript(r)
        expect(gained()).toEqual([queue, start, retry, finish])
        mock.settings.transcription.enabled = true
        texts.set("A:0", "fail")
        const input = { operation: op(), revision: 1 }
        await startTranscript(campaignId, "a", "s1", input)
        await startTranscript(campaignId, "a", "s1", input)
        await expect(startTranscript(campaignId, "a", "s1", { operation: op(), revision: 1 })).rejects.toMatchObject({ status: 409 })
        for (let i = 0; i < 4; i++) {
            await drain()
            await tracks().updateMany({}, { $set: { next: 0 } })
            await chunks().updateMany({}, { $set: { next: 0 } })
            await transcripts().updateMany({}, { $set: { next: 0 } })
        }
        const failed = (await transcripts().findOne({ _id: "s1" }))!
        expect(failed.status).toBe("failed")
        const again = { operation: op(), revision: failed.revision }
        texts.set("A:0", "Agora sim.")
        await retryTranscript(campaignId, "a", "s1", again)
        await retryTranscript(campaignId, "a", "s1", again)
        await drain()
        expect(gained()).toEqual([queue, plus(start!, { ok: 1, conflict: 1 }), plus(retry!, { ok: 1 }), plus(finish!, { error: 1, ok: 1 })])
        const other = await seed("s2")
        await track("s2", "B", m.b, T0, 30000, [{ start: 10000, end: 30000 }])
        await queueTranscript(other)
        await queueTranscript(other)
        expect(gained()[0]).toEqual(plus(queue!, { ok: 1 }))
    })

    it("se o registro do pedido falha, a sessão não entra na fila, e o mesmo pedido vale depois", async () => {
        mock.settings.transcription.enabled = false
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        await queueTranscript(r)
        mock.settings.transcription.enabled = true
        const input = { operation: op(), revision: 1 }
        const insert = vi.spyOn(mongoose.mongo.Collection.prototype, "insertOne").mockRejectedValueOnce(new Error("queda"))
        await expect(startTranscript(campaignId, "a", "s1", input)).rejects.toThrow("queda")
        insert.mockRestore()
        expect(await transcripts().findOne({ _id: "s1" })).toMatchObject({ status: "disabled", revision: 1 })
        expect(await startTranscript(campaignId, "a", "s1", input)).toEqual({ revision: 2 })
    })

    it("cada cobrança da sugestão de personagem tem a própria chave", async () => {
        await scene()
        await drain()
        await lines().updateMany({}, { $unset: { suggestion: 1 } })
        mock.generate.mockReset().mockResolvedValue({ text: "resposta inválida" })
        const doc = (await transcripts().findOne({ _id: "s1" }))!
        for (const claim of ["posse-1", "posse-2"]) await suggestCharacters({ ...doc, claim }, mock.settings.attribution)
        const keys = mock.generate.mock.calls.map(([request]) => (request as { consumptionKey: string }).consumptionKey)
        expect(keys.length).toBeGreaterThan(1)
        expect(new Set(keys).size).toBe(keys.length)
    })

    it("conta o fim uma vez, com a espera e o trabalho separados, e a nova tentativa mede a si mesma", async () => {
        collect()
        mock.settings.attribution.enabled = false
        const start = outcomes("transcript.finish"),
            waits = published("dndicas_campaign_stage_seconds_count", { stage: "transcript", phase: "wait" })
        const r = await seed()
        await track("s1", "A", m.a, T0, 30000, [{ start: 10000, end: 30000 }])
        texts.set("A:0", "fail")
        await queueTranscript(r)
        for (let i = 0; i < 4; i++) {
            await drain(1)
            await tracks().updateMany({}, { $set: { next: 0 } })
            await chunks().updateMany({}, { $set: { next: 0 } })
            await transcripts().updateMany({}, { $set: { next: 0 } })
        }
        const failed = (await transcripts().findOne({ _id: "s1" }))!
        expect(failed.status).toBe("failed")
        expect(outcomes("transcript.finish").error).toBe((start.error ?? 0) + 1)
        texts.set("A:0", "Agora foi.")
        await retryTranscript(campaignId, "a", "s1", { operation: op(), revision: failed.revision })
        expect(await transcripts().findOne({ _id: "s1" })).not.toHaveProperty("startedAt")
        await drain()
        const done = (await transcripts().findOne({ _id: "s1" }))!
        expect(done.queuedAt!).toBeGreaterThanOrEqual(failed.finishedAt!)
        expect(done.finishedAt!).toBeGreaterThanOrEqual(done.startedAt!)
        expect(outcomes("transcript.finish")).toEqual({ ...start, error: (start.error ?? 0) + 1, ok: (start.ok ?? 0) + 1 })
        expect(published("dndicas_campaign_stage_seconds_count", { stage: "transcript", phase: "wait" })).toBe(waits + 2)
    })
})
