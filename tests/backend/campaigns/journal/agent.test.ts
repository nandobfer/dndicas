import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose, { Types } from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries, JournalStates } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { JournalKnowledge } from "@/features/campaigns/models/knowledge"
import { plays } from "@/features/campaigns/models/plays"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import type { Actor } from "@/features/auth/server/actor"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS, type JournalEntryKind } from "@/features/campaigns/journal/constants"
import { userOpexScope, withCampaignContext, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { enabledOpexTools } from "@/features/opex-agent/server/tools/registry"
import { OpexToolError, type OpexToolContext } from "@/features/opex-agent/server/tools/define"
import { createSession, getSessionDetail, listSessions } from "@/features/opex-agent/server/sessions"
import { OpexMessage, OpexSession } from "@/lib/db/models/Opex"
import { campaignJournalTools } from "@/features/campaigns/server/journal/agent-tools"
import { campaignJournalScope } from "@/features/campaigns/server/journal/agent-scope"
import { JOURNAL_REDACTED_TEXT, emptyJournalRefs, journalRefsLost, redactJournalHistory, sanitizeJournalLinks, storedRefs } from "@/features/campaigns/server/journal/agent-refs"
import { AccessAudit, AccessRole } from "@/features/perfix/server/models"
import { grantCampaignsJournalAgent } from "@/lib/db/migrations/grant-campaigns-journal-agent"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { collect, outcomes } from "../../telemetry/signals"
import { lines, sessions, transcripts } from "@/features/campaigns/models/recordings"
import { deployment } from "@/lib/integrations/deployment"

vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/db")>()), dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))

const U = { gm: "b00000000000000000000001", A: "b00000000000000000000002", B: "b00000000000000000000003", out: "b00000000000000000000004" }
const PERMISSIONS = ["campaigns.play", "campaigns.journal.agent"]
const actor = (id: string, permissions = PERMISSIONS): Actor => ({ id, name: id, role: "user", permissions })

let db: MongoMemoryReplSet
let id: string, other: string, a: string

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await ensureCampaignIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
})

beforeEach(async () => {
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: U.gm }))._id)
    other = String((await CampaignModel.create({ name: "Outra", ownerId: U.gm }))._id)
    const members = await MemberModel.create([U.gm, U.A, U.B].map((userId) => ({ userId, campaignId: id, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })))
    await MemberModel.create([U.gm, U.A].map((userId) => ({ userId, campaignId: other, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })))
    a = String(members[1]._id)
})

type Visibility = { mode: "party" | "members" | "master"; memberIds: string[] }

async function seed(title: string, options: { visibility?: Visibility; published?: boolean; body?: string; campaign?: string; kind?: JournalEntryKind } = {}) {
    const content = { status: null, title, body: options.body ?? `${title} no diário.`, tags: [], relations: [], attachments: [], subject: null, sources: [], timeline: null, search: foldAccents(`${title}\n${options.body ?? `${title} no diário.`}`) }
    const doc = await JournalEntries.create({
        campaignId: options.campaign ?? id,
        kind: options.kind ?? "npc",
        draft: content,
        publication: options.published === false ? null : { ...content, kind: options.kind ?? "npc", version: 1, publishedAt: new Date() },
        visibility: options.visibility ?? { mode: "party", memberIds: [] },
        createdBy: U.gm,
        updatedBy: U.gm,
        operation: crypto.randomUUID(),
    })
    return String(doc._id)
}

/** Uma informação sobre a entrada, só para a Ana (`a`). */
async function tell(entryId: string, text: string) {
    const doc = await JournalKnowledge.create({ campaignId: id, entryId, kind: "fact", text, search: foldAccents(text), shown: "rumor", truth: "false", grants: [{ to: a, how: "Leu a carta", session: null, by: [], at: new Date() }], createdBy: U.gm, updatedBy: U.gm, operation: crypto.randomUUID() })
    return String(doc._id)
}

async function playedOn(_id: string, day: number) {
    await plays().deleteOne({ _id } as never)
    await plays().insertOne({ _id, campaignId: id, sessionId: null, title: "", chapter: "", status: "closed", versions: [], current: null, scenes: {}, clues: {}, recordings: [], operations: [], revision: 1, startedAt: day * 86_400_000, endedAt: day * 86_400_000 + 1000, createdBy: U.gm } as never)
}

async function scopeFor(userId: string, campaign = id) {
    return campaignJournalScope(campaign, actor(userId))
}

function contextFor(scope: OpexServerScope): OpexToolContext {
    return { sessionId: new Types.ObjectId().toString(), actorId: scope.kind === "user" ? scope.actor.id : "", scope, journalRefs: emptyJournalRefs() }
}

const tool = (name: string) => campaignJournalTools.find((item) => item.name === name)!

async function run(name: string, input: unknown, context: OpexToolContext) {
    return (await tool(name).execute(tool(name).input.parse(input), context)) as Record<string, unknown>
}

describe("escopo e ferramentas do diário", () => {
    it("só entram com uma campanha no escopo e a permissão, somadas às outras do usuário", async () => {
        const inside = enabledOpexTools([], "user", await scopeFor(U.A))
        const journal = inside.filter((item) => item.group === "campaign-journal")
        expect(journal.map((item) => item.name).sort()).toEqual(["get_campaign_journal_entry", "get_campaign_session_analysis", "get_campaign_state", "get_campaign_timeline", "list_campaign_journal", "list_campaign_sessions", "search_campaign_journal", "search_campaign_transcripts"])
        expect(journal.every((item) => item.risk === "read")).toBe(true)
        const outside = enabledOpexTools([], "user", userOpexScope(actor(U.A)))
        expect(inside.filter((item) => item.group !== "campaign-journal").map((item) => item.name)).toEqual(outside.map((item) => item.name))
        expect(outside.map((item) => item.group)).not.toContain("campaign-journal")
        const admin = enabledOpexTools([], "admin", userOpexScope({ ...actor(U.gm, ["*"]), role: "admin" })).map((item) => item.group)
        expect(admin).not.toContain("campaign-journal")
    })

    it("sem a permissão do agente = 403; sem vínculo com a campanha = 404", async () => {
        await expect(campaignJournalScope(id, actor(U.A, ["campaigns.play"]))).rejects.toMatchObject({ status: 403 })
        await expect(campaignJournalScope(id, actor(U.out))).rejects.toMatchObject({ status: 404 })
        expect(await scopeFor(U.gm)).toMatchObject({ campaign: { id, owner: true } })
    })

    it("campanha informada pela tela: sem vínculo, sem permissão ou em simulação, o escopo segue sem ela", async () => {
        expect(await withCampaignContext(userOpexScope(actor(U.A)), id)).toMatchObject({ campaign: { id, owner: false } })
        for (const reader of [actor(U.out), actor(U.A, ["campaigns.play"]), { ...actor(U.A), realUserId: U.gm }]) expect(await withCampaignContext(userOpexScope(reader), id)).not.toHaveProperty("campaign")
    })

    it("a conversa é a mesma dentro e fora da campanha, e só do próprio usuário", async () => {
        const created = await createSession(U.A, await scopeFor(U.A))
        expect((await listSessions(userOpexScope(actor(U.A)))).map((row) => row.id)).toContain(created.id)
        expect((await getSessionDetail(created.id, userOpexScope(actor(U.A)))).session.id).toBe(created.id)
        await expect(getSessionDetail(created.id, await scopeFor(U.B))).rejects.toMatchObject({ status: 404 })
    })
})

describe("ferramentas de consulta", () => {
    it("jogador só encontra o que foi publicado para ele e as referências ficam registradas", async () => {
        const party = await seed("Dragão da Ponte")
        await seed("Dragão Secreto", { visibility: { mode: "master", memberIds: [] } })
        await seed("Dragão Rascunho", { published: false })
        await seed("Dragão de Outra Mesa", { campaign: other })
        const context = contextFor(await scopeFor(U.A))
        const result = await run("search_campaign_journal", { consulta: "dragao" }, context)
        expect((result.entradas as { titulo: string; link: string }[]).map((row) => [row.titulo, row.link])).toEqual([["Dragão da Ponte", `#diario:npc:${party}`]])
        expect([...context.journalRefs!.entries]).toEqual([party])
        expect(JSON.stringify(result)).not.toMatch(/Secreto|Rascunho|Outra Mesa/)
    })

    it("entrada invisível ou de outra campanha = não encontrada (sem revelar existência)", async () => {
        const hidden = await seed("Covil", { visibility: { mode: "members", memberIds: ["000000000000000000000000"] } })
        const foreign = await seed("Estrangeira", { campaign: other })
        const context = contextFor(await scopeFor(U.A))
        await expect(run("get_campaign_journal_entry", { id: hidden }, context)).rejects.toThrow(OpexToolError)
        await expect(run("get_campaign_journal_entry", { id: foreign }, context)).rejects.toThrow("Entrada não encontrada no diário da campanha.")
        expect(context.journalRefs!.entries.size).toBe(0)
    })

    it("mestre enxerga o que só ele vê, marcado; jogador não recebe o rascunho do estado", async () => {
        await seed("Plano do vilão", { published: false, visibility: { mode: "master", memberIds: [] } })
        await JournalStates.create({ campaignId: id, draft: { scene: "Emboscada", location: "", situation: "", pendingDecision: "" }, publication: null, revision: 1, dirty: true, updatedBy: U.gm })
        const master = await run("search_campaign_journal", { consulta: "vilao" }, contextFor(await scopeFor(U.gm)))
        expect(master.entradas).toEqual([expect.objectContaining({ titulo: "Plano do vilão", soMestre: true })])
        expect(await run("get_campaign_state", {}, contextFor(await scopeFor(U.gm)))).toMatchObject({ rascunhoDoMestre: { cena: "Emboscada" } })
        const player = await run("get_campaign_state", {}, contextFor(await scopeFor(U.A)))
        expect(player.rascunhoDoMestre).toBeUndefined()
        expect(JSON.stringify(player)).not.toContain("Emboscada")
        const list = await run("list_campaign_journal", { tipo: "npc" }, contextFor(await scopeFor(U.A)))
        expect(list.entradas).toEqual([])
    })

    it("contagens, `haMais` e links do corpo registram as fontes de que dependem", async () => {
        const ids = []
        for (let index = 0; index <= JOURNAL_LIMITS.searchGroup; index++) ids.push(await seed(`Goblin ${index}`))
        const hidden = await seed("Goblin oculto", { visibility: { mode: "master", memberIds: [] } })
        const search = contextFor(await scopeFor(U.A))
        const found = await run("search_campaign_journal", { consulta: "goblin" }, search)
        expect(found.entradas).toHaveLength(JOURNAL_LIMITS.searchGroup)
        expect(found.haMais).toBe(true)
        expect(search.journalRefs!.entries.size).toBe(ids.length)
        const list = contextFor(await scopeFor(U.A))
        expect((await run("list_campaign_journal", {}, list)).contagens).toMatchObject({ [JOURNAL_ENTRY_KIND_LABELS.npc]: ids.length })
        expect([...list.journalRefs!.entries].sort()).toEqual([...ids].sort())
        const chapter = await seed("Capítulo", { kind: "chapter", body: `Veja [um](#diario:npc:${ids[0]} "Um"), [outro](#diario:npc:${hidden} "Outro") e [dois][d].\n\n[d]: #diario:npc:${ids[1]}` })
        const read = contextFor(await scopeFor(U.A))
        await run("get_campaign_journal_entry", { id: chapter }, read)
        expect([...read.journalRefs!.entries].sort()).toEqual([chapter, ids[0]!, ids[1]!].sort())
        await JournalStates.create({ campaignId: id, draft: { scene: "", location: "", situation: "", pendingDecision: "" }, publication: { scene: `No [covil](#diario:npc:${hidden})`, location: "", situation: "", pendingDecision: "", publishedAt: new Date() }, revision: 1, dirty: false, updatedBy: U.gm })
        expect((await run("get_campaign_state", {}, contextFor(await scopeFor(U.A)))).cena).toBe("No covil")
    })

    it("o que se sabe sai só para quem recebeu, com a verdade só para o mestre, na entrada, na busca e na linha do tempo", async () => {
        const entry = await seed("Mirella")
        const known = await tell(entry, "Ela trai o grupo.")
        for (const [name, input] of [["get_campaign_journal_entry", { id: entry }], ["search_campaign_journal", { consulta: "trai" }], ["get_campaign_timeline", {}]] as const) {
            const mine = contextFor(await scopeFor(U.A))
            const result = JSON.stringify(await run(name, input, mine))
            expect(result, name).toContain("trai o grupo")
            expect(result, name).not.toMatch(/"mestre"|Falsa/)
            expect([...mine.journalRefs!.knowledge], name).toEqual([expect.stringMatching(new RegExp(`^${known}/`))])
            const other = contextFor(await scopeFor(U.B))
            expect(JSON.stringify(await run(name, input, other)), name).not.toMatch(/trai o|carta|oQueSeSabe/)
            expect(other.journalRefs!.knowledge.size, name).toBe(0)
        }
        const master = JSON.stringify(await run("get_campaign_journal_entry", { id: entry }, contextFor(await scopeFor(U.gm))))
        expect(master).toContain('"verdade":"Falsa"')
    })

    it("acha as falas da sessão que parou no limite de minutos, e não as da que falhou (DND-108)", async () => {
        const instance = deployment("livekit").instance
        for (const status of ["done", "partial", "limit", "failed", "queued"]) {
            await sessions().insertOne({ _id: `${id}:${status}`, instance, campaignId: id, open: false, visibility: "campaign", startedAt: 1 } as never)
            await transcripts().insertOne({ _id: `${id}:${status}`, instance, campaignId: id, status } as never)
            await lines().insertOne({ _id: `${id}:${status}:fala`, session: `${id}:${status}`, at: 1, end: 2, machine: { text: "O dragão acordou" }, search: foldAccents("O dragão acordou") } as never)
        }
        const { falas } = await run("search_campaign_transcripts", { consulta: "dragao" }, contextFor(await scopeFor(U.A)))
        expect((falas as { sessao: string }[]).map((row) => row.sessao.split(":")[1]).sort()).toEqual(["done", "limit", "partial"])
    })

    it("perdeu o vínculo no meio da conversa: a ferramenta recusa", async () => {
        const context = contextFor(await scopeFor(U.A))
        collect()
        const before = outcomes("journal.consult")
        await run("search_campaign_journal", { consulta: "dragao vermelho" }, context)
        await MemberModel.updateOne({ _id: a }, { $set: { status: "removed" } })
        await expect(run("search_campaign_journal", { consulta: "dragao" }, context)).rejects.toThrow("Você não tem mais acesso a esta campanha.")
        // A consulta e a falta de acesso contam à parte, sem o texto buscado (DND-108).
        expect(outcomes("journal.consult")).toEqual({ ...before, ok: (before.ok ?? 0) + 1, denied: (before.denied ?? 0) + 1 })
        expect(telemetry.render()).not.toMatch(/dragao/)
    })
})

describe("retomada da conversa", () => {
    it("mensagem que cita fonte perdida sai redigida na tela, no histórico do modelo e no título automático", async () => {
        const entry = await seed("Pista do mapa", { visibility: { mode: "members", memberIds: [a] } })
        const scope = await scopeFor(U.A)
        const session = await createSession(U.A, scope)
        await OpexSession.updateOne({ _id: session.id }, { $set: { title: "Pista do mapa", journalRefs: { campaigns: [id], entries: [entry], notes: [], recordings: [] } } })
        const sessionId = new Types.ObjectId(session.id)
        await OpexMessage.create([
            { sessionId, seq: 1, role: "user", text: "Qual a pista?", modelMessages: "[]" },
            { sessionId, seq: 3, role: "user", text: "Encerre. O que aconteceu: acharam o mapa", request: { focus: [], time: { requestId: "00000000-0000-4000-8000-000000000001", action: "end", minutes: 30, told: "acharam o mapa" } }, modelMessages: "[]", journalRefs: { campaigns: [id], entries: [entry], notes: [], recordings: [] } },
            { sessionId, seq: 2, role: "assistant", text: "A pista está no [mapa](#diario:npc:" + entry + ").", parts: [{ type: "text", text: "A pista…" }], modelMessages: JSON.stringify([{ role: "assistant", content: "A pista…" }]), journalRefs: { campaigns: [id], entries: [entry], notes: [], recordings: [] } },
        ])
        expect((await getSessionDetail(session.id, scope)).messages[1]!.text).toContain("A pista está")
        expect(JSON.stringify(await getSessionDetail(session.id, scope))).toContain("acharam o mapa")

        await JournalEntries.updateOne({ _id: entry }, { $set: { "visibility.mode": "master", "visibility.memberIds": [] } })
        const detail = await getSessionDetail(session.id, scope)
        expect(detail.messages[1]!.text).toBe(JOURNAL_REDACTED_TEXT)
        expect(JSON.stringify(detail)).not.toContain("Pista do mapa")
        expect(detail.messages[0]!.text).toBe("Qual a pista?")
        // O pedido de tempo leva o relato do mestre: some junto com a mensagem.
        expect(JSON.stringify(detail)).not.toContain("acharam o mapa")
        const history = await redactJournalHistory(scope, await OpexMessage.find({ sessionId }).sort({ seq: 1 }).lean())
        expect(history[1]!.modelMessages).toBe(JSON.stringify([{ role: "assistant", content: JOURNAL_REDACTED_TEXT }]))
    })

    it.each([
        ["ocultada", { closed: true }],
        ["sem este leitor", { readers: [] }],
    ])("época %s redige a resposta que citou o título e o rótulo daquele dia", async (_name, change) => {
        const entry = await seed("A ponte", { kind: "event" })
        await JournalEntries.updateOne({ _id: entry }, { $set: { happened: true } })
        const doc = (await JournalEntries.findById(entry).lean())!
        await playedOn("partida-1", 1)
        const past = { ...doc.publication!, title: "O portal do culto", timeline: { order: 1, label: "Noite do eclipse" } }
        await JournalMoments.create({ campaignId: id, entryId: entry, session: "partida-1", startedAt: 86_400_000, now: { kind: "event", happened: true, draft: doc.draft, made: {} }, before: null, publication: past, readers: [a], closed: false, dirty: false })
        const scope = await scopeFor(U.A)
        const context = contextFor(scope)
        expect(JSON.stringify(await run("get_campaign_timeline", {}, context))).toContain("O portal do culto")
        const talk = await createSession(U.A, scope)
        await OpexMessage.create({ sessionId: new Types.ObjectId(talk.id), seq: 1, role: "assistant", text: "O portal do culto, na Noite do eclipse.", modelMessages: "[]", journalRefs: storedRefs(context.journalRefs!) })
        expect((await getSessionDetail(talk.id, scope)).messages[0]!.text).toContain("O portal do culto")

        await JournalMoments.updateOne({ entryId: entry }, { $set: change })
        expect(await journalRefsLost(scope, context.journalRefs!)).toBe(true)
        expect((await getSessionDetail(talk.id, scope)).messages[0]!.text).toBe(JOURNAL_REDACTED_TEXT)
        // A própria entrada continua visível, com o título de hoje.
        expect(JSON.stringify(await run("get_campaign_timeline", {}, contextFor(scope)))).toContain("A ponte")
    })

    it.each([
        ["retirada", { grants: [] }],
        ["corrigida", { text: "Ela é leal." }],
        ["excluída", { deletedAt: new Date() }],
        // Com quem descobriu sem nome, só a sessão e o "você" mudam no que o Agente leu.
        ["com outra sessão", { "grants.0.session": "partida-2" }],
        ["sem quem descobriu", { "grants.0.by": [] }],
    ])("informação %s interrompe a resposta em andamento e redige a que já a usou", async (_name, change) => {
        const entry = await seed("Mirella")
        const known = await tell(entry, "Ela trai o grupo.")
        await JournalKnowledge.updateOne({ _id: known }, { $set: { "grants.0.by": [a], "grants.0.session": "partida-1" } })
        for (const [index, _id] of ["partida-1", "partida-2"].entries()) await playedOn(_id, index + 1)
        const scope = await scopeFor(U.A)
        const context = contextFor(scope)
        await run("get_campaign_journal_entry", { id: entry }, context)
        const session = await createSession(U.A, scope)
        await OpexMessage.create({ sessionId: new Types.ObjectId(session.id), seq: 1, role: "assistant", text: "Ela trai o grupo.", modelMessages: "[]", journalRefs: storedRefs(context.journalRefs!) })
        expect(await journalRefsLost(scope, context.journalRefs!)).toBe(false)
        expect((await getSessionDetail(session.id, scope)).messages[0]!.text).toBe("Ela trai o grupo.")

        await JournalKnowledge.updateOne({ _id: known }, { $set: change })
        // A entrada continua visível: só a informação mudou.
        expect(await journalRefsLost(scope, context.journalRefs!)).toBe(true)
        expect((await getSessionDetail(session.id, scope)).messages[0]!.text).toBe(JOURNAL_REDACTED_TEXT)
    })

    it("o link que fica na resposta vira fonte dela, inclusive dentro das mensagens do modelo", async () => {
        const [first, second] = [await seed("Vila"), await seed("Porto")]
        const cited = emptyJournalRefs()
        const messages = [{ role: "assistant", content: [{ type: "text", text: `Vá ao [Porto](#diario:npc:${second} "Porto") ou à [Torre](#diario:npc:${new Types.ObjectId()} "Torre").` }] }]
        const clean = await sanitizeJournalLinks(await scopeFor(U.A), id, [`[Vila](#diario:npc:${first})`, messages], cited)
        expect([...cited.entries].sort()).toEqual([first, second].sort())
        expect(clean(messages)[0]!.content[0]!.text).toBe(`Vá ao [Porto](#diario:npc:${second}) ou à Torre.`)
    })

    it("links inventados na resposta viram texto puro antes de gravar", async () => {
        const visible = await seed("Vila")
        const scope = await scopeFor(U.A)
        const invented = new Types.ObjectId().toString()
        const text = `Veja [Vila](#diario:location:${visible}) e [Torre](#diario:${invented}).`
        const sanitize = await sanitizeJournalLinks(scope, id, [text])
        expect(sanitize(text)).toBe(`Veja [Vila](#diario:npc:${visible}) e Torre.`)
    })
})

describe("concessão inicial no Perfix", () => {
    it("concede uma única vez a quem tem campaigns.play explícito e respeita revogação posterior", async () => {
        await Promise.all([AccessRole.init(), AccessAudit.init()])
        const key = "campaigns.journal.agent"
        const roles = await AccessRole.create(
            [["campaigns.play"], [], ["*"], ["campaigns.play", key]].map((permissoes, index) => ({ slug: `perfil-${index}`, nome: "Perfil", permissoes })),
        )
        const read = async () => Promise.all(roles.map(async (role) => (await AccessRole.findById(role._id))!.permissoes))
        await grantCampaignsJournalAgent()
        expect(await read()).toEqual([["campaigns.play", key], [], ["*"], ["campaigns.play", key]])
        expect((await AccessAudit.findOne({ action: "migration.grant-campaigns-journal-agent" }))?.after.roles).toEqual([String(roles[0]._id)])
        await AccessRole.updateOne({ _id: roles[0]._id }, { $pull: { permissoes: key } })
        await grantCampaignsJournalAgent()
        expect((await read())[0]).toEqual(["campaigns.play"])
    })
})
