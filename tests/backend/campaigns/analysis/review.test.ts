import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { defaults } from "@/features/ai/session-analysis"
import { CampaignModel } from "@/features/campaigns/models"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { sessions } from "@/features/campaigns/models/recordings"
import { events } from "@/features/campaigns/models/recordings"
import { analyses, items, stages, versions } from "@/features/campaigns/models/session-analysis"
import { reprocessAnalysis } from "@/features/campaigns/server/analysis/commands"
import { publishAnalysis, unpublishAnalysis } from "@/features/campaigns/server/analysis/publish"
import { readAnalysis, readSessions, readVersion } from "@/features/campaigns/server/analysis/queries"
import { reviewCommand, reviewItems } from "@/features/campaigns/server/analysis/review"
import { holdAnalysisWorker, queueAnalysis, sweepAnalyses } from "@/features/campaigns/server/analysis/worker"
import { JOURNAL_REDACTED_TEXT, analysisRef, emptyJournalRefs, journalRefsLost, redactJournalHistory, redactJournalMessages, redactJournalSessions, storedRefs } from "@/features/campaigns/server/journal/agent-refs"
import { campaignJournalTools } from "@/features/campaigns/server/journal/agent-tools"
import { createEntry, getEntry, updateEntry } from "@/features/campaigns/server/journal/entries"
import { loadViewer } from "@/features/campaigns/server/journal/visibility"
import { journalEntryInputSchema } from "@/features/campaigns/journal/schema"
import { removeMember } from "@/features/campaigns/server/members"
import { userOpexScope, type OpexServerScope } from "@/features/opex-agent/server/scope"
import type { OpexToolContext } from "@/features/opex-agent/server/tools/define"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { OpexSession } from "@/lib/db/models/Opex"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { T0, answerFor, codeOf, op, resetWorld, seedSession, wikiGroupOfPrompt, type World } from "./fixture"
import { collect, outcomes } from "../../telemetry/signals"

const mock = vi.hoisted(() => ({ generate: vi.fn(), notify: vi.fn(), audit: vi.fn(async () => {}), authorized: vi.fn(async () => ["a", "b", "c"]) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: mock.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: mock.notify }))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: mock.authorized }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: mock.generate }))
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/realtime", () => ({ changed: vi.fn() }))
vi.mock("@/features/campaigns/server/tool-realtime", () => ({ clearTools: vi.fn() }))
vi.mock("@/features/campaigns/server/exploration", () => ({ forget: vi.fn(), exploreActive: vi.fn(), exploreFloors: vi.fn() }))
vi.mock("@/features/ai/server/session-analysis", () => ({
    loadSessionAnalysis: async () => ({ settings: { ...defaults, attempts: 2, automaticImages: 0, analysis: { ...defaults.analysis, enabled: true, provider: "openai", model: "m" } }, isDefault: false, updatedAt: null }),
    analysisAvailability: async () => ({ available: true, reason: null }),
}))

let repl: MongoMemoryReplSet
let world: World
type Row = Record<string, unknown>
/** Respostas por grupo; `at` é o trecho do acontecimento que sustenta a proposta. */
let wiki: Partial<Record<string, (Row & { at: string })[]>>
async function drain() {
    for (let i = 0; i < 4; i++) {
        await sweepAnalyses({ schedule: false })
        await stages().updateMany({}, { $set: { next: 0 } })
        await analyses().updateMany({}, { $set: { next: 0 } })
    }
}
const read = (user = "a", published = false) => readAnalysis(world.campaignId, user, "s1", published)
const proposals = async () => (await read()).items.filter((item) => item.group === "wiki")
const proposal = async (title: string) => (await proposals()).find((item) => item.proposal!.title === title)!
const review = (input: Row, user = "a") => reviewItems(world.campaignId, user, "s1", reviewCommand.parse({ operation: op(), ...input }))
const refOf = (item: { id: string; review?: { revision: number } }) => ({ item: item.id, revision: item.review!.revision })
const listOf = (rows: { id: string; review?: { revision: number } }[]) => rows.map((item) => ({ id: item.id, revision: item.review!.revision }))
const command = async () => ({ operation: op(), revision: (await analyses().findOne({ _id: "s1" }))!.revision })
const entry = async (over: Row) => (await createEntry(world.campaignId, "a", op(), journalEntryInputSchema.parse({ kind: "npc", title: "Duque Varn", body: "Senhor da ponte.", visibility: { mode: "party", memberIds: [] }, ...over }))).id
const doc = (id: string) => JournalEntries.findById(id).lean()
/** Conteúdo editável de uma proposta, como a tela devolve. */
const contentOf = (item: Awaited<ReturnType<typeof proposal>>, over: Row = {}) => {
    const { title, kind, text, status, aliases, relations, timeline, attachments, mode, target } = item.proposal!
    return { title, kind, text, status, aliases, relations: relations.map(({ name, label }) => ({ name, label })), timeline, attachments, mode, target, ...over }
}
async function run() {
    await queueAnalysis(await seedSession(world))
    await drain()
}

beforeAll(async () => {
    holdAnalysisWorker(true)
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await ensureCampaignIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    wiki = {}
    mock.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
        const group = wikiGroupOfPrompt(prompt)
        if (!group) return { text: answerFor(prompt), usage: {}, durationMs: 1 }
        const entries = (wiki[group] ?? []).map(({ at, record, ...row }) => ({ kind: "npc", refs: [codeOf(prompt, at)], target: record ? codeOf(prompt, String(record)) : "new", ...row }))
        return { text: JSON.stringify({ entries }), usage: {}, durationMs: 1 }
    })
    world = await resetWorld()
})

describe("propostas para o diário", () => {
    it("propõe o capítulo pelo resumo e liga o NPC existente sem criar outro", async () => {
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Perdeu a ponte.", at: "ponte desabou" }]
        await run()
        expect(await proposal("A ponte e o portão")).toMatchObject({ proposal: { kind: "chapter", target: "new", current: null }, review: { status: "pending", alerts: [] } })
        const duke = await proposal("Duque Varn")
        expect(duke).toMatchObject({ nature: "ocorreu", proposal: { target: `npc:${world.npc}`, current: null }, evidence: [{ lineId: "l1" }] })
        const { entryId } = await review({ kind: "apply", ...refOf(duke), entry: null }) as { entryId: string }
        const saved = (await doc(entryId))!
        expect(saved.draft).toMatchObject({ title: "Duque Varn", body: "Perdeu a ponte.", subject: { kind: "npc", id: world.npc }, sources: [{ recordingId: "s1", lineId: "l1" }] })
        // Nasce só do mestre.
        expect(saved).toMatchObject({ publication: null, visibility: { mode: "master" } })
        await expect(getEntry(await loadViewer(world.campaignId, "b"), entryId)).rejects.toMatchObject({ status: 404 })
    })

    it("nome que serve a mais de um registro fica com o mestre", async () => {
        const varn = await entry({ title: "Duque Varn" })
        const orsino = await entry({ title: "Duque Orsino", body: "Rival." })
        wiki.people = [{ name: "Duque", record: "Duque Varn", text: "Fugiu pela ponte.", at: "ponte desabou" }]
        await run()
        const item = await proposal("Duque")
        expect(item).toMatchObject({ proposal: { target: null, current: null }, review: { alerts: ["ambiguous"] } })
        expect(item.proposal!.options.map((option) => option.title).sort()).toEqual(["Duque Orsino", "Duque Varn"])
        await expect(review({ kind: "apply", ...refOf(item), entry: null })).rejects.toMatchObject({ code: "AMBIGUOUS" })
        await review({ kind: "edit-proposal", ...refOf(item), content: contentOf(item, { target: `entry:${orsino}` }) })
        const chosen = (await proposals()).find((row) => row.id === item.id)!
        expect(chosen).toMatchObject({ proposal: { current: { entryId: orsino, body: "Rival." } }, review: { alerts: [] } })
        await review({ kind: "apply", ...refOf(chosen), entry: chosen.proposal!.current!.revision })
        expect((await doc(orsino))!.draft.body).toBe("Rival.\n\nFugiu pela ponte.")
        expect((await doc(varn))!.draft.body).toBe("Senhor da ponte.")
    })

    it("mostra a divergência, acrescenta sem apagar e vale na hora para quem vê a entrada", async () => {
        const id = await entry({ status: "dead" })
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Reapareceu no portão.", status: "alive", conflict: "O diário o dá como morto.", at: "portão se abriu" }]
        await run()
        const item = await proposal("Duque Varn")
        expect(item).toMatchObject({ proposal: { conflict: "O diário o dá como morto.", status: "alive", current: { status: "dead", pending: false, visibility: "party" } }, review: { alerts: ["divergent"] } })
        await review({ kind: "apply", ...refOf(item), entry: item.proposal!.current!.revision })
        const player = await loadViewer(world.campaignId, "b")
        expect((await getEntry(player, id)).body).toBe("Senhor da ponte.\n\nReapareceu no portão.")
        expect(await doc(id)).toMatchObject({ dirty: false, draft: { status: "alive", body: "Senhor da ponte.\n\nReapareceu no portão." }, visibility: { mode: "party" } })
        // Reaberta e aprovada de novo: o trecho não entra duas vezes.
        await review({ kind: "reopen", items: listOf([await proposal("Duque Varn")]) })
        const again = await proposal("Duque Varn")
        expect(await review({ kind: "apply", ...refOf(again), entry: again.proposal!.current!.revision })).toEqual({ entryId: id, warning: null })
        expect((await getEntry(player, id)).body).toBe("Senhor da ponte.\n\nReapareceu no portão.")
    })

    it("aprovar preserva a origem no catálogo e a relação com um registro já removido", async () => {
        const id = await entry({})
        const catalog = { kind: "monster" as const, id: "a".repeat(24) }
        const relations = [{ entryId: "b".repeat(24), label: "rival de" }]
        await JournalEntries.updateOne({ _id: id }, { $set: { "draft.catalog": catalog, "draft.relations": relations } })
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Fugiu.", at: "ponte desabou" }]
        await run()
        const item = await proposal("Duque Varn")
        await review({ kind: "apply", ...refOf(item), entry: item.proposal!.current!.revision })
        expect((await doc(id))!.draft).toMatchObject({ body: "Senhor da ponte.\n\nFugiu.", catalog, relations })
    })

    it("recusa aprovar quando a ficha ganhou outro registro no meio do caminho", async () => {
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Fugiu.", at: "ponte desabou" }]
        await run()
        const item = await proposal("Duque Varn")
        const id = await entry({ title: "O Encapuzado", subject: { kind: "npc", id: world.npc } })
        await review({ kind: "apply", ...refOf(item), entry: null }).catch(() => undefined)
        const linked = await JournalEntries.find({ campaignId: world.campaignId, "draft.subject.id": world.npc }).lean()
        expect(linked.map((row) => String(row._id))).toEqual([id])
    })

    it("recusa aprovar sobre uma entrada que mudou depois da comparação", async () => {
        const id = await entry({})
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Fugiu.", at: "ponte desabou" }]
        await run()
        const item = await proposal("Duque Varn")
        await JournalEntries.updateOne({ _id: id }, { $inc: { revision: 1 } })
        await expect(review({ kind: "apply", ...refOf(item), entry: item.proposal!.current!.revision })).rejects.toMatchObject({ code: "REVISION_CONFLICT" })
        const now = await proposal("Duque Varn")
        expect(now.review!.alerts).toContain("changed")
        expect((await doc(id))!.draft.body).toBe("Senhor da ponte.")
        expect(now.review!.status).toBe("pending")
    })

    it("repetir a aprovação devolve o resultado sem mexer no que o mestre gravou depois", async () => {
        const id = await entry({})
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Fugiu.", at: "ponte desabou" }]
        await run()
        const input = { kind: "apply", ...refOf(await proposal("Duque Varn")), entry: 1, operation: op() }
        expect(await review(input)).toEqual({ entryId: id, warning: null })
        const { revision } = (await doc(id))!
        await updateEntry(world.campaignId, "a", id, revision, journalEntryInputSchema.parse({ kind: "npc", title: "Duque Varn", body: "Texto do mestre.", visibility: { mode: "party", memberIds: [] } }))
        expect(await review(input)).toEqual({ entryId: id, warning: null })
        expect((await getEntry(await loadViewer(world.campaignId, "b"), id)).body).toBe("Texto do mestre.")
    })

    it("operação de antes da DND-153, que também publicava, continua legível", async () => {
        const id = await entry({})
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Fugiu.", at: "ponte desabou" }]
        await run()
        const input = { kind: "apply", ...refOf(await proposal("Duque Varn")), entry: 1, operation: op() }
        await review(input)
        const saved = (await events().findOne({ "entry.id": id }))!
        await events().updateOne({ _id: saved._id }, { $set: { "entry.publish": true, "entry.warning": "Ela mudou depois da aprovação." } })
        expect(await review(input)).toEqual({ entryId: id, warning: "Ela mudou depois da aprovação." })
    })

    it("o que foi jogado nasce como acontecido; pessoa e lugar, não", async () => {
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", text: "Fugiu.", at: "ponte desabou" }]
        await run()
        for (const [title, happened] of [["A ponte e o portão", true], ["Duque Varn", false]] as const) {
            const { entryId } = (await review({ kind: "apply", ...refOf(await proposal(title)), entry: null })) as { entryId: string }
            expect((await doc(entryId))!.happened, title).toBe(happened)
        }
    })

    it("apelido novo nasce secreto e não chega ao jogador", async () => {
        const id = await entry({})
        wiki.people = [{ name: "Duque Varn", record: "Duque Varn", aliases: ["Máscara Rubra"], text: "Máscara Rubra fugiu.", at: "ponte desabou" }]
        await run()
        const item = await proposal("Duque Varn")
        expect(item.proposal!.aliases).toEqual([{ name: "Máscara Rubra", secret: true }])
        await review({ kind: "apply", ...refOf(item), entry: 1 })
        expect(JSON.stringify(await getEntry(await loadViewer(world.campaignId, "a"), id))).toContain("Máscara Rubra")
        const seen = await getEntry(await loadViewer(world.campaignId, "b"), id)
        expect(seen.body).toContain("fugiu")
        expect(JSON.stringify(seen)).not.toContain("Máscara Rubra")
    })

    it("a operação repetida e o reprocessamento não duplicam entradas nem propostas", async () => {
        wiki.places = [{ kind: "location", name: "Portão de Ferro", text: "Aberto.", at: "portão se abriu" }]
        await run()
        const item = await proposal("Portão de Ferro")
        const input = { kind: "apply", ...refOf(item), entry: null, operation: op() }
        collect()
        const before = outcomes("analysis.review")
        expect(await review(input)).toEqual(await review(input))
        await expect(review({ ...input, operation: op() })).rejects.toMatchObject({ status: 409 })
        expect(outcomes("analysis.review")).toEqual({ ...before, ok: (before.ok ?? 0) + 1, conflict: (before.conflict ?? 0) + 1 })
        expect(await JournalEntries.countDocuments({ campaignId: world.campaignId })).toBe(1)
        const total = await items().countDocuments({ group: "wiki" })
        await reprocessAnalysis(world.campaignId, "a", "s1", await command())
        await drain()
        expect(await items().countDocuments({ group: "wiki" })).toBe(total)
        expect((await proposal("Portão de Ferro")).review!.status).toBe("approved")
    })
})

describe("revisão e publicação", () => {
    const approve = async (visibility: Row = { mode: "party", memberIds: [] }) => {
        const summary = (await read()).items.find((item) => item.section === "summary")!
        await review({ kind: "visibility", items: listOf([summary]), visibility })
        await review({ kind: "approve", items: listOf([(await read()).items.find((item) => item.id === summary.id)!]) })
        return summary.id
    }

    it("só o mestre revisa e publica", async () => {
        await run()
        const [item] = (await read()).items
        await expect(review({ kind: "reject", items: listOf([item!]) }, "b")).rejects.toMatchObject({ status: 403 })
        await expect(publishAnalysis(world.campaignId, "b", "s1", await command())).rejects.toMatchObject({ status: 403 })
    })

    it("o jogador recebe só o aprovado e visível para ele, sem link para a gravação privada", async () => {
        await run()
        await expect(publishAnalysis(world.campaignId, "a", "s1", await command())).rejects.toMatchObject({ status: 409 })
        const id = await approve({ mode: "members", memberIds: [world.members.b] })
        const input = await command()
        collect()
        const before = outcomes("analysis.publish")
        expect(await publishAnalysis(world.campaignId, "a", "s1", input)).toEqual({ version: 1 })
        expect(await publishAnalysis(world.campaignId, "a", "s1", input)).toEqual({ version: 1 })
        expect(outcomes("analysis.publish")).toEqual({ ...before, ok: (before.ok ?? 0) + 1 })
        const seen = await read("b")
        expect(seen).toMatchObject({ status: "published", published: 1, items: [{ id, content: { title: "A ponte e o portão" } }] })
        expect(seen.items).toHaveLength(1)
        expect(JSON.stringify(seen)).not.toMatch(/"(link|lineId|review|stages|versions|proposal|visibility)"/)
        // O instante continua: só o caminho para o áudio depende do compartilhamento.
        expect(seen.items[0]!.evidence).toEqual([{ at: T0 + 10000 }, { at: T0 + 40000 }])
        await expect(read("c")).rejects.toMatchObject({ status: 404 })
        expect((await readSessions(world.campaignId, "b")).sessions).toMatchObject([{ recordingId: "s1", title: "A ponte e o portão" }])
        expect(await readSessions(world.campaignId, "c")).toEqual({ owner: false, sessions: [], feats: [], hooks: [] })
    })

    it("o aviso da publicação chega só a quem via ou passa a ver, sem o id da gravação", async () => {
        await run()
        const id = await approve({ mode: "members", memberIds: [world.members.b] })
        const sent = async (action: () => Promise<unknown>) => {
            mock.notify.mockClear()
            await action()
            return mock.notify.mock.calls.filter(([, event]) => event === CAMPAIGN_EVENTS.analysis).map(([channels, , payload]) => ({ channels, payload }))
        }
        const campaignId = world.campaignId
        const master = { channels: [campaignsUserChannel("a")], payload: { campaignId, recordingId: "s1" } }
        const to = (...users: string[]) => ({ channels: expect.toSatisfy((list: string[]) => [...list].sort().join() === users.map(campaignsUserChannel).join()), payload: { campaignId } })
        expect(await sent(async () => publishAnalysis(campaignId, "a", "s1", await command()))).toEqual([master, to("b")])
        const item = (await read()).items.find((row) => row.id === id)!
        expect(await sent(() => review({ kind: "visibility", items: listOf([item]), visibility: { mode: "members", memberIds: [world.members.c] } }))).toEqual([master])
        // `b` perdeu o item e `c` ganhou: os dois atualizam.
        expect(await sent(async () => publishAnalysis(campaignId, "a", "s1", await command()))).toEqual([master, to("b", "c")])
        expect(await sent(async () => unpublishAnalysis(campaignId, "a", "s1", await command()))).toEqual([master, to("c")])
    })

    it("editar depois de publicar não muda o que está no ar até a próxima versão", async () => {
        await run()
        const id = await approve()
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        const item = (await read()).items.find((row) => row.id === id)!
        await review({ kind: "edit", ...refOf(item), content: { text: "Texto corrigido" } })
        expect((await read("b")).items[0]!.content.text).toBe("A ponte caiu e o portão se abriu.")
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        expect(await read("b")).toMatchObject({ published: 2, items: [{ content: { text: "Texto corrigido" } }] })
        expect((await read()).versions).toMatchObject([{ version: 2, live: true, items: { recap: 1 } }, { version: 1, live: false, items: { recap: 1 } }])
        await unpublishAnalysis(world.campaignId, "a", "s1", await command())
        await expect(read("b")).rejects.toMatchObject({ status: 404 })
        // O histórico abre as duas para o mestre, e nenhuma para o jogador.
        const past = await readVersion(world.campaignId, "a", "s1", 1)
        expect(past.items).toMatchObject([{ id, content: { text: "A ponte caiu e o portão se abriu." }, evidence: [{ lineId: "l1" }, { lineId: "l4" }] }])
        expect((await readVersion(world.campaignId, "a", "s1", 2)).items[0]!.content.text).toBe("Texto corrigido")
        expect((await read()).versions!.map((version) => version.live)).toEqual([false, false])
        await expect(readVersion(world.campaignId, "b", "s1", 1)).rejects.toMatchObject({ status: 403 })
        await expect(readVersion(world.campaignId, "a", "s1", 3)).rejects.toMatchObject({ status: 404 })
    })

    it("com a campanha arquivada, o mestre ainda abre as versões, e o jogador não", async () => {
        await run()
        const id = await approve()
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        await review({ kind: "edit", ...refOf((await read()).items.find((row) => row.id === id)!), content: { text: "Texto corrigido" } })
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        await CampaignModel.updateOne({ _id: world.campaignId }, { $set: { status: "archived" } })
        expect((await read()).versions!.map((version) => version.version)).toEqual([2, 1])
        expect((await readVersion(world.campaignId, "a", "s1", 1)).items).toMatchObject([{ content: { text: "A ponte caiu e o portão se abriu." }, evidence: [{ lineId: "l1" }, { lineId: "l4" }] }])
        expect((await readVersion(world.campaignId, "a", "s1", 2)).items[0]!.content.text).toBe("Texto corrigido")
        await expect(readVersion(world.campaignId, "b", "s1", 1)).rejects.toMatchObject({ status: 403 })
        await expect(unpublishAnalysis(world.campaignId, "a", "s1", await command())).rejects.toMatchObject({ code: "ARCHIVED" })
    })

    it("sem o último destinatário, o item deixa de contar entre os que algum jogador vê", async () => {
        await run()
        await approve({ mode: "members", memberIds: [world.members.b] })
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        expect((await read()).versions).toMatchObject([{ live: true, items: { recap: 1 }, seen: { recap: 1 } }])
        await removeMember(world.campaignId, "a", world.members.b)
        const [version] = (await read()).versions!
        expect(version).toMatchObject({ live: true, items: { recap: 1 } })
        expect(version!.seen).toEqual({})
    })

    it("o item do grupo só conta enquanto algum jogador pode ler a análise", async () => {
        await run()
        await approve()
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        const live = async () => (await read()).versions![0]!
        await removeMember(world.campaignId, "a", world.members.b)
        expect((await live()).seen).toEqual({ recap: 1 })
        // Quem perdeu a permissão de jogar também não lê mais.
        mock.authorized.mockResolvedValueOnce(["a"])
        expect((await live()).seen).toEqual({})
        await removeMember(world.campaignId, "a", world.members.c)
        expect(await live()).toMatchObject({ live: true, items: { recap: 1 }, seen: {} })
        expect((await live()).seen).toEqual({})
    })

    it("excluir o áudio não tira do ar a análise nem a transcrição que ela cita", async () => {
        await run()
        await approve()
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        await sessions().updateOne({ _id: "s1" }, { $set: { audioStatus: "deleted", visibility: "campaign" } })
        const seen = await read("b")
        expect(seen).toMatchObject({ status: "published", items: [{ content: { title: "A ponte e o portão" } }] })
        expect(seen.items[0]!.evidence[0]!.link).toContain("/sessoes/s1")
        await reprocessAnalysis(world.campaignId, "a", "s1", await command())
        await drain()
        expect(await read("b")).toMatchObject({ published: 1, items: [{ id: seen.items[0]!.id }] })
    })

    it("dois mestres na mesma revisão: a segunda gravação é recusada", async () => {
        await run()
        const item = (await read()).items.find((row) => row.section === "summary")!
        await review({ kind: "edit", ...refOf(item), content: { text: "Primeira" } })
        await expect(review({ kind: "edit", ...refOf(item), content: { text: "Segunda" } })).rejects.toMatchObject({ status: 409 })
    })

    it("avisa quando o item cita um NPC que os jogadores ainda não conhecem", async () => {
        await run()
        const item = (await read()).items.find((row) => row.section === "summary")!
        await review({ kind: "edit", ...refOf(item), content: { text: "Duque Varn vigiava a ponte." } })
        const alerts = async () => (await read()).items.find((row) => row.id === item.id)!.review!.alerts
        expect(await alerts()).toEqual(["unpublished"])
        await entry({})
        expect(await alerts()).toEqual([])
    })

    it("quem sai da campanha perde o que foi liberado para ele", async () => {
        await run()
        await approve({ mode: "members", memberIds: [world.members.b, world.members.c] })
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        await removeMember(world.campaignId, "a", world.members.b)
        await expect(read("b")).rejects.toMatchObject({ status: 404 })
        const kept = [(await versions().findOne({ session: "s1" }))!.items[0]!, (await items().findOne({ session: "s1", status: "approved" }))!]
        expect(kept.map((item) => item.visibility.memberIds)).toEqual([[world.members.c], [world.members.c]])
        expect((await read("c")).items).toHaveLength(1)
        await sessions().deleteMany({})
        await expect(read("c")).rejects.toMatchObject({ status: 404 })
    })
})

describe("agente do diário", () => {
    const publish = async () => {
        const list = (await read()).items.filter((item) => item.group !== "wiki")
        const [summary, ...rest] = [list.find((item) => item.section === "summary")!, ...list.filter((item) => item.section !== "summary")]
        await review({ kind: "visibility", items: listOf([summary]), visibility: { mode: "party", memberIds: [] } })
        const fresh = (await read()).items.filter((item) => [summary.id, rest[0]!.id].includes(item.id))
        await review({ kind: "approve", items: listOf(fresh) })
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        return { shown: summary.id, hidden: rest[0]!.id }
    }
    const contextOf = async (user: string): Promise<OpexToolContext> => {
        const { memberId, owner } = await loadViewer(world.campaignId, user)
        return { sessionId: "x", actorId: user, scope: userOpexScope({ id: user, permissions: ["campaigns.play", "campaigns.journal.agent"] } as Parameters<typeof userOpexScope>[0], { id: world.campaignId, memberId, owner }), journalRefs: emptyJournalRefs() }
    }
    const use = async (name: string, input: Row, context: OpexToolContext) => {
        const tool = campaignJournalTools.find((item) => item.name === name)!
        return (await tool.execute(tool.input.parse(input), context)) as Row
    }

    it("lê só o publicado, inclusive para o mestre, e cita a página da análise", async () => {
        await run()
        expect(await use("list_campaign_sessions", {}, await contextOf("a"))).toEqual({ sessoes: [], haMais: false })
        await expect(use("get_campaign_session_analysis", { id: "s1" }, await contextOf("a"))).rejects.toThrow("não tem análise publicada")
        const { shown, hidden } = await publish()
        for (const user of ["a", "b"]) {
            const context = await contextOf(user)
            expect((await use("list_campaign_sessions", {}, context)).sessoes).toMatchObject([{ id: "s1", titulo: "A ponte e o portão", link: `/campanhas/${world.campaignId}/sessoes/s1/analise` }])
            expect((await use("get_campaign_session_analysis", { id: "s1" }, context)).resumo).toHaveLength(1)
            // O item aprovado como "Só mestre" fica fora do que o agente lê.
            const item = (await read("b")).items.find((row) => row.id === shown)!
            expect([...context.journalRefs!.analyses]).toEqual([analysisRef("s1", item)])
            expect(JSON.stringify([...context.journalRefs!.analyses])).not.toContain(hidden)
        }
        await expect(use("list_campaign_sessions", {}, { ...(await contextOf("b")), scope: userOpexScope({ id: "z", permissions: ["campaigns.play", "campaigns.journal.agent"] } as Parameters<typeof userOpexScope>[0], { id: world.campaignId, memberId: "z", owner: false }) })).rejects.toThrow("não tem mais acesso")
    })

    it("rolagem secreta ou privada não aparece em nenhuma ferramenta do agente, nem para o mestre com tudo publicado", async () => {
        const critical = (rollId: string, sequence: number, visibility: string) => ({
            campaignId: world.campaignId,
            operation: op(),
            rollId,
            memberId: world.members.b,
            sequence,
            createdAt: new Date(T0 + 5000),
            author: { memberId: world.members.b, name: `Autor-${rollId}`, primaryColor: "#fff" },
            label: `Rotulo-${rollId}`,
            result: { terms: [{ dice: "d20", quantity: 1, results: [20] }], total: visibility === "public" ? 25 : 9731 },
            visibility,
            readers: [world.members.b],
        })
        await DiceRolls.collection.insertMany([critical("aberta", 1, "public"), critical("secreta", 2, "secret"), critical("privada", 3, "private")] as never[])
        await run()
        const chapter = await proposal("A ponte e o portão")
        await review({ kind: "apply", ...refOf(chapter), entry: null })
        const open = async () => (await read()).items.filter((item) => !["wiki", "plan", "state", "outside"].includes(item.group))
        await review({ kind: "visibility", items: listOf(await open()), visibility: { mode: "party", memberIds: [] } })
        await review({ kind: "approve", items: listOf(await open()) })
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        const saved = (await JournalEntries.findOne({ campaignId: world.campaignId, kind: "chapter" }).lean())!
        for (const user of ["a", "b", "c"]) {
            const context = await contextOf(user)
            const listed = await use("list_campaign_sessions", {}, context)
            // Só o crítico público conta: a soma não denuncia os outros dois.
            expect(JSON.stringify(listed)).toMatch(/"valor":1,"motivo":"[^"]*20/)
            const answers = [
                listed,
                await use("get_campaign_session_analysis", { id: "s1" }, context),
                await use("list_campaign_journal", { tipo: "chapter" }, context),
                // O capítulo aplicado nasce "Só mestre".
                ...(user === "a" ? [await use("get_campaign_journal_entry", { id: String(saved._id) }, context)] : []),
                await use("get_campaign_state", {}, context),
                ...(await Promise.all(["secreta", "privada", "9731"].flatMap((consulta) => ["search_campaign_journal", "search_campaign_transcripts"].map((name) => use(name, { consulta }, context))))),
            ]
            // O total pode aparecer como valor ou texto, mas não como parte de um ID hexadecimal.
            expect(JSON.stringify(answers)).not.toMatch(/(Autor|Rotulo)-(secreta|privada)|\b9731\b/)
        }
    })

    it("despublicar ou restringir redige a resposta que dependia da análise", async () => {
        await run()
        const { shown } = await publish()
        const context = await contextOf("b")
        await use("get_campaign_session_analysis", { id: "s1" }, context)
        const lost = () => journalRefsLost(context.scope!, context.journalRefs!)
        expect(await lost()).toBe(false)
        const item = (await read()).items.find((row) => row.id === shown)!
        await review({ kind: "visibility", items: listOf([item]), visibility: { mode: "members", memberIds: [world.members.c] } })
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        expect(await lost()).toBe(true)
        const other = await contextOf("c")
        await use("list_campaign_sessions", {}, other)
        await unpublishAnalysis(world.campaignId, "a", "s1", await command())
        expect(await journalRefsLost(other.scope!, other.journalRefs!)).toBe(true)
    })

    it("publicar o mesmo item com outro texto redige a resposta antiga na tela, na lista e no histórico do modelo", async () => {
        await run()
        const { shown } = await publish()
        const context = await contextOf("b")
        await use("get_campaign_session_analysis", { id: "s1" }, context)
        const scope = context.scope!
        const journalRefs = storedRefs(context.journalRefs!)
        // A leitura da sessão não traz `modelMessages`, e a do histórico só traz ele.
        const message = { role: "assistant" as const, text: "SEGREDO", parts: [{ type: "text" as const, text: "SEGREDO" }], journalRefs }
        const stored = { role: "assistant" as const, modelMessages: '[{"role":"assistant","content":"SEGREDO"}]', journalRefs }
        const session = (await OpexSession.create({ title: "SEGREDO", summary: "SEGREDO", userId: "b", journalRefs })).toObject()
        const outputs = async () => JSON.stringify([await redactJournalMessages(scope, [message]), await redactJournalHistory(scope, [stored]), await redactJournalSessions(scope, [session])])

        // Publicar de novo sem mexer no texto mantém a resposta.
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        expect(await outputs()).not.toContain(JOURNAL_REDACTED_TEXT)

        const item = (await read()).items.find((row) => row.id === shown)!
        await review({ kind: "edit", ...refOf(item), content: { text: "Versão sem o segredo" } })
        expect(await outputs()).not.toContain(JOURNAL_REDACTED_TEXT)
        await publishAnalysis(world.campaignId, "a", "s1", await command())
        const redacted = await outputs()
        expect(redacted).toContain(JOURNAL_REDACTED_TEXT)
        expect(redacted).not.toContain("SEGREDO")
    })

    it("o link do diário colado num item não leva o id escondido ao jogador", async () => {
        await run()
        const id = await entry({ visibility: { mode: "master", memberIds: [] } })
        const summary = (await read()).items.find((item) => item.section === "summary")!
        await review({ kind: "edit", ...refOf(summary), content: { text: `O [duque](#diario:npc:${id}) fugiu.` } })
        await publish()
        expect((await read("b")).items[0]!.content.text).toBe("O duque fugiu.")
    })
})
