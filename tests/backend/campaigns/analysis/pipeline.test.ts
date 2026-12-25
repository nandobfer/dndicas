import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { defaults } from "@/features/ai/session-analysis"
import { indexes, lines, sessions, transcripts } from "@/features/campaigns/models/recordings"
import { analyses, analysisIndexes, items, stages } from "@/features/campaigns/models/session-analysis"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { holdAnalysisWorker, queueAnalysis, recoverAnalyses, sweepAnalyses } from "@/features/campaigns/server/analysis/worker"
import { reprocessAnalysis, retryAnalysis, startAnalysis } from "@/features/campaigns/server/analysis/commands"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"
import { editLine } from "@/features/campaigns/server/recordings/transcription/commands"
import { WINDOW_CHARS } from "@/features/campaigns/analysis/windows"
import { plays } from "@/features/campaigns/models/plays"
import { collect, outcomes, published } from "../../telemetry/signals"
import { T0, answerFor, codeOf, line, narration, op, recording, resetWorld, seedSession, stageOf, transcript, type World } from "./fixture"

const mock = vi.hoisted(() => ({ generate: vi.fn(), notify: vi.fn(), audit: vi.fn(async () => {}), settings: { current: null as unknown } }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: mock.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: mock.notify }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: async () => ["a", "b", "c"] }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: mock.generate }))
vi.mock("@/features/ai/server/session-analysis", () => ({
    loadSessionAnalysis: async () => ({ settings: mock.settings.current, isDefault: false, updatedAt: null }),
    analysisAvailability: async (s: typeof defaults) => ({ available: s.analysis.enabled, reason: null }),
}))

let repl: MongoMemoryReplSet
let world: World
const settings = (over: Partial<typeof defaults> = {}, enabled = true) => ({ ...defaults, attempts: 2, automaticImages: 0, ...over, analysis: { ...defaults.analysis, enabled, provider: "openai" as const, model: "m" } })
const calls = (stage: string) => mock.generate.mock.calls.filter(([request]) => stageOf(request.prompt) === stage)
const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.01 }
async function drain(times = 4) {
    for (let i = 0; i < times; i++) {
        await sweepAnalyses({ schedule: false })
        await stages().updateMany({}, { $set: { next: 0 } })
        await analyses().updateMany({}, { $set: { next: 0 } })
    }
}
const analysis = async () => (await analyses().findOne({ _id: "s1" }))!
const command = async () => ({ operation: op(), revision: (await analysis()).revision })

beforeAll(async () => {
    holdAnalysisWorker(true)
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await indexes()
    await analysisIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    mock.settings.current = settings()
    mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => ({ text: answerFor(prompt), usage, durationMs: 1 }))
    world = await resetWorld()
})

describe("fila e gatilho", () => {
    it("roda as etapas em ordem depois da transcrição e termina pronta para revisão", async () => {
        await queueAnalysis(await seedSession(world))
        expect((await transcripts().findOne({ _id: "s1" }))!.analyze).toBeUndefined()
        await drain()
        expect(mock.generate.mock.calls.map(([request]) => stageOf(request.prompt)).at(0)).toBe("digest")
        expect(mock.generate).toHaveBeenCalledTimes(12)
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        expect(dto).toMatchObject({ status: "review", owner: true, stale: false, incomplete: false })
        expect(dto.stages!.map((s) => [s.key, s.state])).toEqual([
            ["facts", "done"],
            ["digest:0", "done"],
            ["recap", "done"],
            ["points", "done"],
            ["analysis", "done"],
            ["feats", "done"],
            ["highlights", "done"],
            ["wiki:findings", "done"],
            ["wiki:people", "done"],
            ["wiki:places", "done"],
            ["wiki:quests", "done"],
            ["wiki:story", "done"],
            ["state", "done"],
        ])
        expect(dto.stages![1]).toMatchObject({ model: "m", usage: { input: 10, output: 5, cost: 0.01 } })
        // Consumo na origem própria, em nome do dono, e sem ficha nem nota do mestre no texto enviado.
        expect(mock.generate.mock.calls[0]![0]).toMatchObject({ endUser: "a", consumption: { origin: "campaign-session-analysis", subject: "s1" } })
        expect(JSON.stringify(mock.generate.mock.calls)).not.toContain("SEGREDO")
        // O andamento avisa só o mestre, só com ids.
        for (const [channels, , payload] of mock.notify.mock.calls) {
            expect(channels).toHaveLength(1)
            expect(Object.keys(payload).sort()).toEqual(["campaignId", "recordingId"])
        }
    })

    it("recupera a pendência gravada quando a fila não chegou a ser criada", async () => {
        await seedSession(world)
        await recoverAnalyses()
        await drain()
        expect((await analysis()).status).toBe("review")
        expect(mock.generate).toHaveBeenCalledTimes(12)
    })

    it("com o início manual, espera o mestre; a operação repetida não reinicia", async () => {
        mock.settings.current = settings({ automatic: false })
        await queueAnalysis(await seedSession(world))
        await drain()
        expect((await analysis()).status).toBe("disabled")
        expect(mock.generate).not.toHaveBeenCalled()
        const input = await command()
        const first = await startAnalysis(world.campaignId, "a", "s1", input)
        expect(await startAnalysis(world.campaignId, "a", "s1", input)).toEqual(first)
        await drain()
        expect((await analysis()).status).toBe("review")
        await expect(startAnalysis(world.campaignId, "b", "s1", await command())).rejects.toMatchObject({ status: 403 })
    })

    it("sem transcrição, entrega os dados da mesa e os feitos objetivos sem chamar a IA", async () => {
        await seedSession(world, { transcript: { status: "failed", analyze: undefined }, lines: [line(1, world.members.b, "   ")] })
        await lines().deleteMany({})
        await DiceRolls.collection.insertOne({
            campaignId: world.campaignId,
            operation: op(),
            rollId: "r1",
            memberId: world.members.b,
            sequence: 1,
            createdAt: new Date(T0 + 5000),
            author: { memberId: world.members.b, name: "Garrick", primaryColor: "#fff" },
            result: { terms: [{ dice: "d20", quantity: 1, results: [20] }], total: 25 },
        } as never)
        await startAnalysis(world.campaignId, "a", "s1", { operation: op(), revision: 0 })
        await drain()
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        expect(mock.generate).not.toHaveBeenCalled()
        expect(dto).toMatchObject({ status: "review", incomplete: true })
        expect(dto.items.find((i) => i.content.key === "criticals")).toMatchObject({ group: "feat", section: "objective", content: { value: 1, members: [{ name: "Bia" }] } })
    })
})

describe("rolagens restritas", () => {
    it("crítico secreto ou privado não entra em feitos, no texto enviado à IA nem nas propostas, nem para o mestre", async () => {
        let sequence = 0
        const critical = (rollId: string, visibility?: string) => ({
            campaignId: world.campaignId,
            operation: op(),
            rollId,
            memberId: world.members.b,
            sequence: ++sequence,
            createdAt: new Date(T0 + 5000),
            author: { memberId: world.members.b, name: `Autor-${rollId}`, primaryColor: "#fff" },
            label: `Rotulo-${rollId}`,
            result: { terms: [{ dice: "d20", quantity: 1, results: [20] }], total: 25 },
            ...(visibility ? { visibility, readers: [world.members.b] } : {}),
        })
        await DiceRolls.collection.insertMany([critical("antiga"), critical("aberta", "public"), critical("secreta", "secret"), critical("privada", "private")] as never[])
        await queueAnalysis(await seedSession(world))
        await drain()
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        expect(dto.items.find((i) => i.content.key === "criticals")).toMatchObject({ content: { value: 2 } })
        const stored = JSON.stringify([dto, mock.generate.mock.calls, await stages().find({}).toArray(), await items().find({}).toArray()])
        expect(stored).not.toMatch(/(Autor|Rotulo)-(secreta|privada)/)
    })
})

describe("falhas e retomada", () => {
    it("falha de uma etapa não derruba as outras, e a nova tentativa só refaz a que falhou e o que usa o resultado dela", async () => {
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            if (stageOf(prompt) === "recap") throw new Error("chave sk-SEGREDO recusada")
            // Sem o resumo, o modelo não escolhe nenhuma cena.
            if (stageOf(prompt) === "highlights") return { text: '{"highlights":[]}', usage, durationMs: 1 }
            return { text: answerFor(prompt), usage, durationMs: 1 }
        })
        await queueAnalysis(await seedSession(world))
        await drain()
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        expect(dto.status).toBe("partial")
        expect(dto.stages!.find((s) => s.key === "recap")).toMatchObject({ state: "failed", code: "provider", retrying: false, attempts: 2 })
        expect(JSON.stringify(dto)).not.toContain("SEGREDO")
        expect(dto.items.some((i) => i.group === "analysis")).toBe(true)
        expect(calls("recap")).toHaveLength(2)
        expect(dto.items.some((i) => i.group === "highlight")).toBe(false)

        mock.generate.mockClear()
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => ({ text: answerFor(prompt), usage, durationMs: 1 }))
        await retryAnalysis(world.campaignId, "a", "s1", { ...(await command()), stage: "recap" })
        await drain()
        expect(mock.generate.mock.calls.map(([request]) => stageOf(request.prompt))).toEqual(["recap", "highlights"])
        const after = await readAnalysis(world.campaignId, "a", "s1")
        expect(after.status).toBe("review")
        expect(after.items.filter((i) => i.group === "highlight").map((i) => i.content.title)).toEqual(["A queda da ponte", "O portão"])
        expect(after.items.some((i) => i.proposal?.kind === "chapter")).toBe(true)
    })

    it("resposta fora do formato conta como inválida e é repetida", async () => {
        let first = true
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            const broken = first
            first = false
            return { text: broken ? "não sei" : answerFor(prompt), usage, durationMs: 1 }
        })
        await queueAnalysis(await seedSession(world))
        await drain()
        expect(calls("digest")).toHaveLength(2)
        expect((await analysis()).status).toBe("review")
    })

    it("retoma depois de uma queda sem repetir o que concluiu", async () => {
        await queueAnalysis(await seedSession(world))
        // Queda no meio da recapitulação: outro processo assume a posse e a resposta atrasada é descartada.
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            if (stageOf(prompt) === "recap") await analyses().updateOne({ _id: "s1" }, { $set: { claim: "outro", until: Date.now() - 1 } })
            return { text: answerFor(prompt), usage, durationMs: 1 }
        })
        await sweepAnalyses({ schedule: false })
        expect((await stages().findOne({ _id: "s1:digest:0" }))!.state).toBe("done")
        const states = (await stages().find({ session: "s1", key: "recap" }).toArray()).map((s) => s.state)
        expect(states).toEqual(["pending"])
        expect(await items().countDocuments({ group: "recap", section: "summary" })).toBe(0)

        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => ({ text: answerFor(prompt), usage, durationMs: 1 }))
        await drain()
        expect(calls("digest")).toHaveLength(1)
        expect(await items().countDocuments({ group: "recap", section: "summary" })).toBe(1)
        expect((await analysis()).status).toBe("review")
    })

    it("com o agente desligado, a etapa fica indisponível sem gastar tentativas", async () => {
        await queueAnalysis(await seedSession(world))
        mock.settings.current = settings({}, false)
        await drain()
        expect(mock.generate).not.toHaveBeenCalled()
        expect((await stages().findOne({ _id: "s1:digest:0" }))!.code).toBe("unavailable")
        expect((await stages().findOne({ _id: "s1:recap" }))!.code).toBe("dependency")
        expect((await analysis()).status).toBe("partial")
    })
})

describe("resumo sem sustentação", () => {
    it("o resumo que só cita um plano é recusado e não vira capítulo", async () => {
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            // O plano nem chega ao modelo: `codeOf` não o acha e devolve um código inexistente.
            if (stageOf(prompt) === "recap") return { text: JSON.stringify({ title: "Regicídio", summary: [{ text: "O grupo matou o duque.", refs: [codeOf(prompt, "matou o duque")] }] }), usage, durationMs: 1 }
            return { text: answerFor(prompt), usage, durationMs: 1 }
        })
        await queueAnalysis(await seedSession(world))
        await drain()
        expect(calls("recap")[0]![0].prompt).not.toContain("matou o duque")
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        expect(dto.stages!.find((s) => s.key === "recap")).toMatchObject({ state: "failed", code: "invalid" })
        expect(dto.items.some((i) => i.section === "summary" || i.proposal?.kind === "chapter")).toBe(false)
        expect(JSON.stringify(dto)).not.toMatch(/Regicídio|O grupo matou/)
        // O plano segue nos pontos, com o rótulo dele.
        expect(dto.items.find((i) => i.section === "plan")).toMatchObject({ nature: "intencao" })
    })
    it("o título não mantém a afirmação do parágrafo descartado, nem no capítulo", async () => {
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            const summary = [{ text: "A ponte caiu.", refs: [codeOf(prompt, "ponte desabou")] }, { text: "Depois, o grupo matou o duque.", refs: [] }]
            if (stageOf(prompt) === "recap") return { text: JSON.stringify({ title: "O grupo matou o duque", summary }), usage, durationMs: 1 }
            return { text: answerFor(prompt), usage, durationMs: 1 }
        })
        await queueAnalysis(await seedSession(world))
        await drain()
        const dto = await readAnalysis(world.campaignId, "a", "s1")
        const title = "Sessão de 14/11/2023, 19:13"
        expect(dto.items.find((i) => i.section === "summary")!.content).toMatchObject({ title, text: "A ponte caiu." })
        expect(dto.items.find((i) => i.proposal?.kind === "chapter")!.proposal).toMatchObject({ title, text: "A ponte caiu." })
        expect(JSON.stringify(dto)).not.toContain("grupo matou")
    })
})

describe("narração e intenção no mesmo trecho", () => {
    const digest = (events: (prompt: string) => object[]) =>
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            if (stageOf(prompt) === "digest") return { text: JSON.stringify({ events: events(prompt) }), usage, durationMs: 1 }
            if (stageOf(prompt) === "recap") {
                // O modelo reconta tudo o que recebeu.
                const rows = prompt.split("\n").filter((row) => /^E\d+ \| /.test(row))
                return { text: JSON.stringify({ title: "Sessão", summary: rows.map((row) => ({ text: row.split("] ")[1], refs: [row.split(" | ")[0]] })) }), usage, durationMs: 1 }
            }
            if (stageOf(prompt) === "points") return { text: JSON.stringify({ items: [{ section: "decision", nature: "ocorreu", text: "O grupo matou o duque", refs: [codeOf(prompt, "matou o duque")] }] }), usage, durationMs: 1 }
            return { text: answerFor(prompt), usage, durationMs: 1 }
        })
    const run = async () => {
        await queueAnalysis(await seedSession(world))
        await drain()
        return readAnalysis(world.campaignId, "a", "s1")
    }
    const facts = (dto: Awaited<ReturnType<typeof run>>) => JSON.stringify(dto.items.filter((i) => i.nature === "ocorreu"))
    const bridge = (prompt: string) => ({ type: "event", nature: "ocorreu", text: "A ponte desabou", about: [], refs: [codeOf(prompt, "ponte desaba")] })

    it("o acontecimento que junta as duas falas não entra no resumo nem no capítulo", async () => {
        digest((prompt) => [bridge(prompt), { type: "event", nature: "ocorreu", text: "O portão se abriu e o grupo matou o duque", about: [], refs: [codeOf(prompt, "portão se abre"), codeOf(prompt, "mato o duque")] }])
        const dto = await run()
        for (const stage of ["recap", "highlights", "wiki"]) for (const [request] of calls(stage)) expect(request.prompt).not.toContain("matou o duque")
        expect(dto.items.find((i) => i.section === "summary")).toMatchObject({ content: { text: "A ponte desabou" } })
        expect(dto.items.find((i) => i.proposal?.kind === "chapter")!.proposal!.text).toBe("A ponte desabou")
        expect(facts(dto)).not.toContain("matou o duque")
        expect(dto.items.find((i) => i.section === "plan")).toMatchObject({ nature: "intencao", content: { text: "O grupo matou o duque" } })
    })
    it("separados na leitura, o fato entra e a intenção fica com o rótulo dela", async () => {
        digest((prompt) => [
            bridge(prompt),
            { type: "event", nature: "ocorreu", text: "O portão se abriu", about: [], refs: [codeOf(prompt, "portão se abre")] },
            { type: "decision", nature: "ocorreu", text: "O grupo matou o duque", about: [], refs: [codeOf(prompt, "mato o duque")] },
        ])
        const dto = await run()
        expect(dto.items.find((i) => i.section === "summary")!.content.text).toBe("A ponte desabou\n\nO portão se abriu")
        expect(facts(dto)).not.toContain("matou o duque")
        expect(dto.items.find((i) => i.section === "plan")).toMatchObject({ nature: "intencao" })
    })
})

describe("reprocessamento", () => {
    it("corrigir uma fala marca como desatualizada e refaz só a janela dela", async () => {
        const { a, b } = world.members
        const filler = "x".repeat(WINDOW_CHARS - 200)
        await queueAnalysis(
            await seedSession(world, { lines: [line(1, a, `A ponte desaba atrás de vocês. ${filler}`, narration), line(2, b, "Amanhã eu mato o duque."), line(3, a, `O portão se abre. ${filler}`, narration)] }),
        )
        await drain()
        expect(calls("digest")).toHaveLength(2)
        const summary = (await items().findOne({ group: "recap", section: "summary" }))!
        const plan = (await items().findOne({ group: "recap", section: "plan" }))!
        await items().updateOne({ _id: summary._id }, { $set: { edit: { text: "Versão do mestre" } } })
        await items().updateOne({ _id: plan._id }, { $set: { status: "rejected" } })

        await editLine(world.campaignId, "a", "s1", "l3", { operation: op(), revision: 1, text: "O portão se abre com um estrondo." })
        expect(await analysis()).toMatchObject({ stale: true, status: "review" })
        mock.generate.mockClear()
        await reprocessAnalysis(world.campaignId, "a", "s1", await command())
        await drain()
        expect(calls("digest")).toHaveLength(1)
        expect(calls("digest")[0]![0].prompt).toContain("estrondo")
        expect(await analysis()).toMatchObject({ status: "review", generation: 2 })
        expect((await analysis()).stale).toBeUndefined()
        // A edição e a rejeição do mestre continuam, sem itens repetidos.
        expect(await items().findOne({ _id: summary._id })).toMatchObject({ edit: { text: "Versão do mestre" } })
        expect(await items().find({ group: "recap", section: "plan" }).toArray()).toMatchObject([{ _id: plan._id, status: "rejected" }])
    })

    it("reprocessar sem mudança não chama a IA", async () => {
        await queueAnalysis(await seedSession(world))
        await drain()
        const before = await items().find({}).sort({ _id: 1 }).toArray()
        mock.generate.mockClear()
        await reprocessAnalysis(world.campaignId, "a", "s1", await command())
        await drain()
        expect(mock.generate).not.toHaveBeenCalled()
        expect(await items().find({}).sort({ _id: 1 }).toArray()).toEqual(before)
    })
})

describe("quem lê", () => {
    it("o rascunho nunca chega ao jogador e a sessão privada não é revelada", async () => {
        await queueAnalysis(await seedSession(world))
        await drain()
        await expect(readAnalysis(world.campaignId, "b", "s1")).rejects.toMatchObject({ status: 404 })
        await sessions().updateOne({ _id: "s1" }, { $set: { visibility: "campaign" } })
        const dto = await readAnalysis(world.campaignId, "b", "s1")
        expect(dto).toMatchObject({ status: "none", items: [] })
        expect(dto).not.toHaveProperty("stages")
        expect(dto).not.toHaveProperty("revision")
    })
})

describe("DND-108: correções e medição", () => {
    it("corrigir uma fala da segunda gravação da partida também deixa a análise desatualizada", async () => {
        await queueAnalysis(await seedSession(world))
        await drain()
        const { a } = world.members
        await sessions().insertOne(recording(world, { _id: "s2", startedAt: T0 + 700_000, endedAt: T0 + 900_000 }))
        await transcripts().insertOne(transcript(world, { _id: "s2" }))
        await lines().insertOne(line(9, a, "O sino toca.", { session: "s2" }))
        await plays().deleteMany({})
        await plays().insertOne({ _id: "p1", campaignId: world.campaignId, sessionId: null, title: "", chapter: "", status: "closed", versions: [], current: null, scenes: {}, clues: {}, recordings: ["s1", "s2"], operations: [], revision: 1, startedAt: T0, endedAt: T0 + 900_000, createdBy: "a" } as never)
        expect((await analysis()).stale).toBeUndefined()
        await editLine(world.campaignId, "a", "s2", "l9", { operation: op(), revision: 1, text: "O sino toca três vezes." })
        expect(await analysis()).toMatchObject({ stale: true, status: "review" })
        await plays().deleteMany({})
    })

    it("conta o fim da análise uma vez, com a espera e o trabalho separados", async () => {
        collect()
        const start = outcomes("analysis.finish").ok ?? 0
        const count = (phase: string) => published("dndicas_campaign_stage_seconds_count", { stage: "analysis", phase })
        const before = [count("wait"), count("work")]
        await queueAnalysis(await seedSession(world))
        await drain(6)
        expect((await analysis()).status).toBe("review")
        expect(outcomes("analysis.finish").ok).toBe(start + 1)
        expect([count("wait"), count("work")]).toEqual(before.map((n) => n + 1))
        const { queuedAt, startedAt, finishedAt } = await analysis()
        expect([queuedAt! <= startedAt!, startedAt! <= finishedAt!]).toEqual([true, true])
        // Reprocessar é outra tentativa: os horários antigos não viram uma duração enorme.
        await reprocessAnalysis(world.campaignId, "a", "s1", await command())
        expect(await analysis()).not.toHaveProperty("startedAt")
        expect((await analysis()).queuedAt!).toBeGreaterThanOrEqual(finishedAt!)
    })

    it("sem o agente, a análise termina como recusa, e não como falha", async () => {
        collect()
        const start = outcomes("analysis.finish")
        await queueAnalysis(await seedSession(world))
        mock.settings.current = settings({}, false)
        await drain(6)
        expect(outcomes("analysis.finish").refused).toBe((start.refused ?? 0) + 1)
        expect(outcomes("analysis.finish").error).toBe(start.error)
    })
})

describe("medição (DND-108)", () => {
    const names = ["queue", "start", "retry", "reprocess", "finish"]
    const all = () => Object.fromEntries(names.map((name) => [name, outcomes(`analysis.${name}`)]))
    let before: ReturnType<typeof all>
    const gained = () =>
        Object.fromEntries(
            Object.entries(all())
                .map(([name, row]) => [name, Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value - (before[name]![key] ?? 0)]).filter(([, value]) => value))] as const)
                .filter(([, row]) => Object.keys(row).length),
        )
    beforeEach(() => {
        collect()
        before = all()
    })

    it("a fila automática, o reprocessamento e o fim são contados separados, e a repetição não conta", async () => {
        await queueAnalysis(await seedSession(world))
        await drain()
        expect(gained()).toEqual({ queue: { ok: 1 }, finish: { ok: 1 } })
        const input = await command()
        await reprocessAnalysis(world.campaignId, "a", "s1", input)
        await reprocessAnalysis(world.campaignId, "a", "s1", input)
        await expect(reprocessAnalysis(world.campaignId, "a", "s1", { ...input, operation: op() })).rejects.toMatchObject({ status: 409 })
        await drain()
        expect(gained()).toEqual({ queue: { ok: 1 }, reprocess: { ok: 1, conflict: 1 }, finish: { ok: 2 } })
    })

    it("a análise desligada não entra na fila; o pedido do mestre conta como início", async () => {
        mock.settings.current = settings({ automatic: false } as never)
        await queueAnalysis(await seedSession(world))
        expect(gained()).toEqual({})
        await startAnalysis(world.campaignId, "a", "s1", await command())
        await drain()
        expect(gained()).toEqual({ start: { ok: 1 }, finish: { ok: 1 } })
    })

    it("uma etapa que falhou deixa o resultado parcial, e tentar de novo é contado à parte", async () => {
        let broken = true
        mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
            if (broken && stageOf(prompt) === "points") throw new Error("provedor fora")
            return { text: answerFor(prompt), usage, durationMs: 1 }
        })
        await queueAnalysis(await seedSession(world))
        await drain(6)
        expect((await analysis()).status).toBe("partial")
        expect(gained()).toEqual({ queue: { ok: 1 }, finish: { partial: 1 } })
        broken = false
        await retryAnalysis(world.campaignId, "a", "s1", await command())
        await drain()
        expect(gained()).toEqual({ queue: { ok: 1 }, retry: { ok: 1 }, finish: { partial: 1, ok: 1 } })
    })

    it("falhar ao gravar só o horário de início não interrompe a análise", async () => {
        await queueAnalysis(await seedSession(world))
        const collection = mongoose.mongo.Collection.prototype,
            update = collection.updateOne
        const failing = vi.spyOn(collection, "updateOne").mockImplementation(function (this: typeof collection, ...args: Parameters<typeof update>) {
            const change = args[1] as { $set?: object }
            return change.$set && Object.keys(change.$set).join() === "startedAt" ? Promise.reject(new Error("queda")) : update.apply(this, args)
        } as typeof update)
        try {
            await sweepAnalyses({ schedule: false })
        } finally {
            failing.mockRestore()
        }
        expect(mock.generate).toHaveBeenCalled()
        await drain()
        expect((await analysis()).status).toBe("review")
    })
})
