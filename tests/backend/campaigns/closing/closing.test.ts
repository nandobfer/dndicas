import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalNotes } from "@/features/campaigns/models/journal"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { sessions, transcripts } from "@/features/campaigns/models/recordings"
import { analyses, items, stages } from "@/features/campaigns/models/session-analysis"
import type { ClosingDto, PlayDto } from "@/features/campaigns/play/dto"
import { readAnalysis, readSessions } from "@/features/campaigns/server/analysis/queries"
import { holdAnalysisWorker, queueAnalysis, recoverAnalyses } from "@/features/campaigns/server/analysis/worker"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { add, P, plan } from "../plan/build"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { state, U } from "../world/mocks"
import { addPeople, addRecording, answer, codeOf, drain, prompts, resetAnalysis, settings, stageOf } from "./ai"
import { ai, generate } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))
vi.mock("@/features/campaigns/server/dto", async (original) => ({ ...(await original<object>()), userLabels: async (ids: string[]) => new Map(ids.map((id) => [id, { name: id === U.A ? "Bia" : "Caio" }])) }))
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/session-analysis", async () => (await import("./mocks")).analysisServer)

setupWorld()
beforeEach(async () => {
    holdAnalysisWorker(true)
    await resetAnalysis()
    await JournalNotes.deleteMany({})
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Ritual", "session", "A cripta")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
})

const S = P("Descida")
const T = 1_700_000_000_000
const api = caller("plays", playsRoute as unknown as Handler)
const blank = { summary: "", notes: [] as string[], without: [] as string[], shared: [] as string[], finished: null as boolean | null }
const manual = (over: Record<string, unknown> = {}, status = 201, operation = op()) => read(api("manual", "POST", { sessionId: null, title: "Noite na taverna", startedAt: T, endedAt: T + 3_600_000, ...over }, { operation }), status) as Promise<ClosingDto & { code: string; error: string }>
const closing = (id: string) => read(api(`${id}/closing`)) as Promise<ClosingDto>
const save = (id: string, over: Partial<typeof blank>, rev: number, status = 200) => read(api(`${id}/closing`, "POST", { ...blank, ...over }, { rev }), status) as Promise<ClosingDto>
const start = () => read(api("", "POST", { sessionId: S }), 201) as Promise<PlayDto>
const end = (id: string, over?: Partial<typeof blank>) => read(api(`${id}/end`, "POST", over ? { closing: { ...blank, ...over } } : {})) as Promise<PlayDto>
const owner = async () => String((await MemberModel.findOne({ campaignId: world.id, userId: U.gm }))!._id)

describe("registrar a sessão", () => {
    it("sem Escudo, sem gravação e fora do plano: o resumo do mestre basta para a análise", async () => {
        const dto = await manual({ summary: "O grupo salvou Mirella.\n\nGarrick quer atacar o duque amanhã." })
        expect(dto).toMatchObject({ play: { title: "Noite na taverna", sessionId: null, status: "closed", chapter: "" }, closing: { finished: null, revision: 1 }, analysis: { id: dto.play.id, status: "queued", waiting: false } })
        answer({
            digest: (prompt) => ({
                events: [
                    { type: "event", nature: "ocorreu", text: "Mirella foi salva", about: ["Mirella"], refs: [codeOf(prompt, "salvou Mirella")] },
                    { type: "decision", nature: "intencao", text: "Garrick quer atacar o duque", about: ["Garrick"], refs: [codeOf(prompt, "atacar o duque")] },
                ],
            }),
            recap: (prompt) => ({ title: "Resgate", summary: [{ text: "Mirella foi salva.", refs: [codeOf(prompt, "Mirella foi salva")] }] }),
        })
        await drain()
        const view = await readAnalysis(world.id, U.gm, dto.play.id)
        expect(view).toMatchObject({ status: "review", startedAt: T, play: { title: "Noite na taverna", planned: false } })
        const recap = view.items.find((item) => item.group === "recap" && item.section === "summary")!
        expect(recap.evidence).toEqual([{ at: T + 3_600_000, lineId: null, from: "summary", text: "O grupo salvou Mirella." }])
    })

    it("repetir o pedido devolve a mesma, e os dados são conferidos", async () => {
        const operation = op()
        const first = await manual({}, 201, operation)
        expect((await manual({}, 201, operation)).play.id).toBe(first.play.id)
        expect(await plays().countDocuments({})).toBe(1)
        await manual({ title: "" }, 400)
        await manual({ endedAt: T - 1 }, 400)
        await manual({ startedAt: Date.now() + 86_400_000, endedAt: Date.now() + 90_000_000 }, 400)
        await manual({ sessionId: P("Portão") }, 404)
        await manual({ recordings: [op()] }, 404)
        const recording = await addRecording(T, [])
        await manual({ recordings: [recording] })
        expect((await manual({ recordings: [recording] }, 409)).code).toBe("RECORDING_LINKED")
    })

    it("o mesmo pedido enviado duas vezes ao mesmo tempo registra uma sessão só", async () => {
        // A primeira guarda a cópia do plano. Daí em diante, registrar não muda mais nada além da própria sessão.
        await manual()
        const operation = op()
        const twice = await Promise.all([1, 2, 3].map(() => manual({ summary: "O grupo salvou Mirella." }, 201, operation)))
        expect(new Set(twice.map((dto) => dto.play.id)).size).toBe(1)
        expect(await plays().countDocuments({})).toBe(2)
        expect(await plays().countDocuments({ operations: operation })).toBe(1)
    })

    it("a mesma gravação em dois pedidos simultâneos entra em uma sessão só", async () => {
        await manual()
        const recording = await addRecording(T, [])
        const sent = await Promise.all([1, 2].map(async () => (await api("manual", "POST", { sessionId: null, title: "Noite", startedAt: T, endedAt: T + 1, recordings: [recording] })).status))
        expect(sent.sort()).toEqual([201, 409])
        expect(await plays().countDocuments({ recordings: recording })).toBe(1)
    })

    it("com a sessão do plano, guarda o roteiro usado e aceita trocar depois", async () => {
        const { play } = await manual({ sessionId: S, title: "" })
        expect(play).toMatchObject({ title: "Descida", chapter: "A cripta" })
        await drain()
        const dto = (await read(api(`${play.id}/plan`, "POST", { sessionId: P("Ritual") }))) as ClosingDto
        expect(dto.play).toMatchObject({ sessionId: P("Ritual"), title: "Ritual" })
        expect((await plays().findOne({ _id: play.id }))!.versions).toHaveLength(2)
        await read(api(`${play.id}/plan`, "POST", { sessionId: null }))
        expect((await closing(play.id)).play.sessionId).toBeNull()
    })
})

it("trocar o roteiro com a comparação em andamento descarta o resultado do roteiro antigo", async () => {
    answer({
        digest: (prompt) => ({ events: [{ type: "event", nature: "ocorreu", text: "O portão se abriu", about: [], refs: [codeOf(prompt, "O portão")] }] }),
        recap: (prompt) => ({ title: "Portão", summary: [{ text: "O portão se abriu.", refs: [codeOf(prompt, "O portão se abriu")] }] }),
        plan: (prompt) => ({ items: [{ target: codeOf(prompt, "Portão"), text: "O portão foi aberto.", refs: [codeOf(prompt, "O portão se abriu")] }] }),
    })
    const respond = generate.getMockImplementation()!
    let swapped = false
    const { play } = await manual({ sessionId: S, title: "", summary: "O portão foi aberto.", finished: true })
    generate.mockImplementation(async (request: { prompt: string }) => {
        if (stageOf(request.prompt) === "plan" && !swapped) {
            swapped = true
            await read(api(`${play.id}/plan`, "POST", { sessionId: P("Ritual") }))
        }
        return respond(request)
    })
    await drain()
    expect(swapped).toBe(true)
    const view = await readAnalysis(world.id, U.gm, play.id)
    expect(view.status).toBe("review")
    expect(view.items.filter((item) => item.group === "plan").map((item) => item.plan!.nodeId)).toEqual([P("Ritual")])
})

describe("encerrar e esperar as fontes", () => {
    it("duas gravações viram uma análise, depois da última transcrição", async () => {
        const { play } = await start()
        const one = await addRecording(T, [])
        const two = await addRecording(T + 1_000_000, [], { status: "queued" })
        for (const id of [one, two]) await read(api(`${play.id}/recordings/${id}`, "POST", {}))
        await queueAnalysis((await transcripts().findOne({ _id: one }))!)
        expect(await analyses().countDocuments({})).toBe(0)
        await end(play.id)
        expect((await closing(play.id)).analysis).toEqual({ id: one, status: "none", waiting: true })
        await recoverAnalyses()
        expect(await analyses().countDocuments({})).toBe(0)
        await transcripts().updateOne({ _id: two }, { $set: { status: "done", analyze: op() } })
        await queueAnalysis((await transcripts().findOne({ _id: two }))!)
        expect((await analyses().find({}).toArray()).map((row) => row._id)).toEqual([one])
        // Quem chega por qualquer gravação, ou pela partida, abre a mesma revisão.
        for (const id of [one, two, play.id]) expect((await readAnalysis(world.id, U.gm, id)).recordingId).toBe(one)
    })

    it("a partida em andamento segura a análise; a gravação sem partida continua como antes", async () => {
        const loose = await addRecording(T, [])
        await queueAnalysis((await transcripts().findOne({ _id: loose }))!)
        expect(await analyses().countDocuments({ _id: loose })).toBe(1)
        const { play } = await start()
        // A que já tinha análise própria empresta o id à partida.
        await read(api(`${play.id}/recordings/${loose}`, "POST", {}))
        await end(play.id)
        expect((await plays().findOne({ _id: play.id }))!.analysisId).toBe(loose)
        expect(await analyses().countDocuments({})).toBe(1)
    })

    it("a queda entre encerrar e enfileirar é retomada, e com o início manual ela espera o mestre", async () => {
        ai.settings = settings({ automatic: false })
        const { play } = await start()
        await end(play.id, { summary: "Fim." })
        expect((await analyses().findOne({}))!.status).toBe("disabled")
        // Sem gravação, a aba Sessões é o caminho de volta do mestre.
        expect((await readSessions(world.id, U.gm)).drafts).toEqual([{ recordingId: play.id, startedAt: expect.any(Number), title: "Descida", status: "disabled", pending: 0 }])
        expect((await readSessions(world.id, U.A)).drafts).toBeUndefined()
        await analyses().deleteMany({})
        await plays().updateOne({ _id: play.id }, { $set: { analyze: "x" } })
        await recoverAnalyses()
        expect(await analyses().countDocuments({ _id: play.id, status: "disabled" })).toBe(1)
        expect((await plays().findOne({ _id: play.id }))!.analyze).toBeUndefined()
    })

    it("a sessão reconstruída do histórico só é analisada quando o mestre pede", async () => {
        const { play } = await manual({ summary: "Um." })
        await plays().updateOne({ _id: play.id }, { $set: { origin: "import", when: { precision: "approximate", text: "verão de 2024" } }, $unset: { analyze: 1, analysisId: 1 } })
        await Promise.all([analyses().deleteMany({}), stages().deleteMany({})])
        expect(await readAnalysis(world.id, U.gm, play.id)).toMatchObject({ when: { precision: "approximate", text: "verão de 2024" }, play: { offered: true } })
        // Corrigir o resumo não a coloca na fila.
        await save(play.id, { summary: "Dois." }, (await closing(play.id)).closing.revision)
        await recoverAnalyses()
        expect(await analyses().countDocuments({})).toBe(0)
        await read(api(`${play.id}/analyze`, "POST", {}, { as: U.A }), 403)
        const asked = (await read(api(`${play.id}/analyze`, "POST", {}))) as ClosingDto
        expect(asked.analysis).toMatchObject({ id: play.id, status: "queued" })
        expect((await readAnalysis(world.id, U.gm, play.id)).play).not.toHaveProperty("offered")
    })

    it("mudar o que ela lê marca como desatualizada; dizer se terminou, não", async () => {
        const { play } = await manual({ summary: "Um." })
        await drain()
        const saved = await save(play.id, { summary: "Um.", finished: false }, 1)
        expect((await analyses().findOne({}))!.stale).toBeFalsy()
        await save(play.id, { summary: "Dois." }, 1, 409)
        await save(play.id, { summary: "Dois." }, saved.closing.revision)
        expect((await analyses().findOne({}))!.stale).toBe(true)
    })
})

describe("fontes escritas e sigilo", () => {
    it("revalida escolhas locais fora das 100 recentes sem incluir notas privadas ou revogadas", async () => {
        const { play } = await start()
        const note = { campaignId: world.id, memberId: world.a, userId: U.A, title: "Nota", body: "Texto", entryId: null, sharedWithMaster: true, revision: 1, search: "" }
        const chosen = await JournalNotes.create({ ...note, operation: op() })
        const hidden = await JournalNotes.create({ ...note, sharedWithMaster: false, operation: op() })
        await JournalNotes.insertMany(Array.from({ length: 100 }, () => ({ ...note, operation: op() })))
        expect((await closing(play.id)).journal.map(row => row.id)).not.toContain(chosen.id)
        const path = `${play.id}/closing?shared=${chosen.id}&shared=${hidden.id}`
        const dto = await read(api(path)) as ClosingDto
        expect(dto.journal).toHaveLength(101)
        expect(dto.journal.map(row => row.id)).toContain(chosen.id)
        expect(dto.journal.map(row => row.id)).not.toContain(hidden.id)
        expect(dto.closing.shared).toEqual([])
        await JournalNotes.updateOne({ _id: chosen._id }, { $set: { sharedWithMaster: false } })
        expect((await read(api(path)) as ClosingDto).journal).toHaveLength(100)
        await read(api(`${play.id}/closing?shared=invalida`), 400)
    })

    it("fato comprova, anotação só dá contexto, e o que não foi autorizado não sai do servidor", async () => {
        const { play } = await start()
        const [fact, note, hidden, out] = [op(), op(), op(), op()]
        const write = (id: string, kind: string, text: string) => read(api(`${play.id}/notes`, "POST", { id, kind, text, sceneId: null }))
        await write(fact, "fact", "A ponte caiu.")
        await write(out, "fact", "FATO-DE-FORA")
        await write(note, "note", "ANOTACAO-AUTORIZADA o duque desconfia")
        await write(hidden, "note", "SEGREDO-NAO-AUTORIZADO")
        const base = { campaignId: world.id, title: "Minha nota", entryId: null, revision: 1, search: "" }
        const [mine, theirs, private_] = await JournalNotes.create([
            { ...base, memberId: await owner(), userId: U.gm, body: "NOTA-DO-MESTRE", sharedWithMaster: false, operation: op() },
            { ...base, memberId: world.a, userId: U.A, body: "NOTA-COMPARTILHADA", sharedWithMaster: true, operation: op() },
            { ...base, memberId: world.b, userId: U.B, body: "NOTA-SO-DO-JOGADOR", sharedWithMaster: false, operation: op() },
        ])
        const before = await closing(play.id)
        expect(before.journal.map((row) => [row.excerpt, row.author]).sort()).toEqual([["NOTA-COMPARTILHADA", "Bia"], ["NOTA-DO-MESTRE", null]])
        await end(play.id, { notes: [note], without: [out], shared: [theirs!.id, private_!.id] })
        expect((await closing(play.id)).closing).toMatchObject({ notes: [note], without: [out], shared: [theirs!.id] })
        answer({
            digest: (prompt) => ({
                events: [
                    { type: "event", nature: "ocorreu", text: "A ponte caiu", about: [], refs: [codeOf(prompt, "A ponte caiu")] },
                    { type: "discovery", nature: "ocorreu", text: "DUQUE-DESCONFIA", about: [], refs: [codeOf(prompt, "ANOTACAO-AUTORIZADA")] },
                    // Cada leitura só conhece as próprias fontes.
                ].filter((event) => event.refs[0] !== "X0"),
            }),
        })
        await drain()
        const sent = prompts().join("\n")
        for (const text of ["SEGREDO-NAO-AUTORIZADO", "FATO-DE-FORA", "NOTA-SO-DO-JOGADOR", "NOTA-DO-MESTRE"]) expect(sent).not.toContain(text)
        expect(prompts("digest").join("\n")).toContain("NOTA-COMPARTILHADA")
        expect(mine).toBeTruthy()
        // Anotação e fato nunca vão na mesma leitura.
        expect(prompts("digest").filter((prompt) => prompt.includes("ANOTACAO-AUTORIZADA") && prompt.includes("A ponte caiu"))).toEqual([])
        expect(prompts("recap").join("\n")).toContain("A ponte caiu")
        // Nada que veio só de anotação chega às etapas que escrevem texto publicável.
        for (const stage of ["recap", "points", "analysis", "feats", "highlights"] as const) {
            expect(prompts(stage).join("\n")).not.toContain("DUQUE-DESCONFIA")
            expect(prompts(stage).join("\n")).not.toContain("ANOTACAO-AUTORIZADA")
        }
    })

    it("quem deixou de compartilhar a nota deixa de ser lido", async () => {
        const note = await JournalNotes.create({ campaignId: world.id, memberId: world.a, userId: U.A, title: "Nota", body: "NOTA-COMPARTILHADA", entryId: null, sharedWithMaster: true, revision: 1, search: "", operation: op() })
        const { play } = await start()
        await end(play.id, { summary: "Fim.", shared: [note.id] })
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })
        await drain()
        expect(prompts().join("\n")).not.toContain("NOTA-COMPARTILHADA")
        expect((await closing(play.id)).journal).toEqual([])
    })

    it("o jogador não abre o encerramento nem a revisão, e não registra", async () => {
        const { play } = await manual({ summary: "SEGREDO-DO-RESUMO" })
        await drain()
        for (const [path, method, body] of [[`${play.id}/closing`, "GET"], [`${play.id}/closing`, "POST", blank], ["manual", "POST", {}], [`${play.id}/plan`, "POST", { sessionId: null }]] as const)
            expect((await api(path, method, body, { as: U.A })).status).toBeGreaterThanOrEqual(403)
        await expect(readAnalysis(world.id, U.A, play.id)).rejects.toMatchObject({ status: 404 })
        state.user = U.gm
        await read(api(`${play.id}/closing`, "GET", undefined, { campaign: world.other }), 404)
    })

    it("o jogador recebe link só da gravação compartilhada", async () => {
        const open = await addRecording(T, [], { visibility: "campaign" })
        const closed = await addRecording(T + 1_000_000, [])
        const { play } = await manual({ recordings: [open, closed], startedAt: T, endedAt: T + 2_000_000 })
        const gm = await owner()
        for (const id of [open, closed]) await addPeople(id, [{ member: gm, user: U.gm, name: "Ana", owner: true }])
        await drain()
        const evidence = [{ lineId: null, at: T + 10_000 }, { lineId: null, at: T + 1_010_000, recording: closed }, { lineId: null, at: T, from: "summary" as const, ref: "s:x" }]
        await analyses().updateOne({ _id: open }, { $set: { status: "review", published: 1 } })
        const { versions } = await import("@/features/campaigns/models/session-analysis")
        await versions().insertOne({ _id: `${open}:1`, session: open, campaignId: world.id, version: 1, title: "Sessão", items: [{ _id: "i", group: "recap", section: "summary", order: 0, nature: "occurred", content: { text: "x" }, evidence, visibility: { mode: "party", memberIds: [] } }], publishedBy: U.gm, publishedAt: 1 } as never)
        const view = await readAnalysis(world.id, U.A, play.id)
        expect(view.items[0]!.evidence).toEqual([{ at: T + 10_000, lineId: null, link: expect.stringContaining(open) }, { at: T + 1_010_000 }])
        expect(view.play).toBeUndefined()
        expect(JSON.stringify(view)).not.toContain(closed)
    })
})

it("campanha arquivada consulta, mas não encerra nem registra", async () => {
    const { play } = await manual()
    await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
    expect((await closing(play.id)).canEdit).toBe(false)
    await manual({}, 409)
    expect(await items().countDocuments({ session: "x" })).toBe(0)
    expect(await stages().countDocuments({ session: play.id })).toBe(0)
    expect(await sessions().countDocuments({})).toBe(0)
})
