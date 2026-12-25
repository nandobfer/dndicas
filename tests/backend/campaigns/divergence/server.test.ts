import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { PlanOutcome } from "@/features/campaigns/analysis/plan-review"
import type { DivergencesDto } from "@/features/campaigns/divergence/dto"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { divergenceDecisions, divergenceReadings, divergenceRuns } from "@/features/campaigns/models/divergences"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { analyses, items, type ItemDoc } from "@/features/campaigns/models/session-analysis"
import { sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { reviewItems } from "@/features/campaigns/server/analysis/review"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { factsChanged } from "@/features/campaigns/server/facts-changed"
import { recoverDivergences } from "@/features/campaigns/server/divergence/recovery"
import { divergencesRoute } from "@/features/campaigns/server/divergence/route"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { sweepDivergences } from "@/features/campaigns/server/divergence/worker"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { add, all, connect, P, plan } from "../plan/build"
import { resetChapters } from "../chapters/mocks"
import { addEntry, caller, editEntry, happen, journal, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"
import { agent, ai, calls, factCode, itemCode, promptsOf } from "./mocks"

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
const T = 1_700_000_000_000
const DAY = 86_400_000
const api = caller("divergences", divergencesRoute as unknown as Handler)
const playApi = caller("plays", playsRoute as unknown as Handler)
const ONE = P("Noite 1")
const BRAKKA = "O pacto com Brakka"

beforeEach(async () => {
    resetChapters()
    ai.answers = {}
    ai.before = null
    access.lost = false
    holdAnalysisWorker(true)
    holdDivergenceWorker(true)
    await Promise.all([divergenceRuns(), divergenceReadings(), divergenceDecisions(), plays(), items(), analyses(), structureStages(), sessionPreps(), sessionVersions()].map((rows) => rows.deleteMany({} as never)))
    await Promise.all([AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), JournalEntries.deleteMany({}), JournalMoments.deleteMany({})])
    await CampaignPlans.create({
        campaignId: world.id,
        ...plan(
            add("A cripta", "chapter"),
            add("Noite 1", "session", "A cripta"),
            add("Portão", "scene", "Noite 1"),
            add("Emboscada de Brakka", "scene", "Noite 1"),
            add("A guerra", "chapter"),
            add("Noite 2", "session", "A guerra", { status: "prepared" }),
            add("Rendição", "scene", "Noite 2", { status: "prepared", requires: [all("Emboscada de Brakka")] }),
            connect("Portão", "Emboscada de Brakka"),
        ),
        revision: 1,
        editedAt: new Date(),
        updatedBy: U.gm,
    })
})

const load = () => read(api("")) as Promise<DivergencesDto>
const post = async (path: string, data: unknown, rev: number, status = 200, over: object = {}) => read(api(path, "POST", data, { rev, ...over }), status) as Promise<DivergencesDto & { code: string }>
const analyze = async (status = 202) => post("analyze", {}, (await load()).run.revision, status)
const sweep = async () => {
    await divergenceRuns().updateMany({}, { $set: { next: 0 } })
    await sweepDivergences({ schedule: false })
}

/** Uma partida jogada pela rota real e revisada direto no banco. */
async function play(session = ONE, day = 0) {
    const dto = (await read(playApi("", "POST", { sessionId: session }), 201)) as { play: { id: string } }
    await read(playApi(`${dto.play.id}/end`, "POST", {}))
    await plays().updateOne({ _id: dto.play.id }, { $set: { startedAt: T + day * DAY, endedAt: T + day * DAY + 1 } })
    await divergenceRuns().deleteMany({})
    return dto.play.id
}
async function told(session: string, outcome: PlanOutcome, title: string, over: Partial<ItemDoc> = {}) {
    const planned = outcome === "improvised" ? null : P(title)
    const doc: ItemDoc = { _id: randomUUID(), session, campaignId: world.id, group: "plan", section: "plan", stage: "plan", fingerprint: title, order: 0, status: "approved", machine: { nodeId: planned, kind: planned && "scene", title, text: `${title}.`, outcome }, evidence: [], alerts: [], visibility: { mode: "owner", memberIds: [] } as never, revision: 1, updatedAt: T, ...over }
    await items().insertOne(doc)
    return doc._id
}
const row = (dto: DivergencesDto, kind: string, title?: string) => dto.divergences.find((item) => item.kind === kind && (!title || item.title === title))
const linkBrakka = () => {
    ai.answers = {
        match: (prompt) => ({ links: [{ fact: factCode(prompt, BRAKKA), item: itemCode(prompt, "Emboscada de Brakka"), way: "replaces", confidence: "sure", why: "A trégua ocupou o lugar da luta." }] }),
        effects: (prompt) => ({ effects: [{ fact: factCode(prompt, BRAKKA), item: itemCode(prompt, "Rendição"), contradicts: true, confidence: "likely", why: "A cena supõe Brakka como inimigo." }] }),
    }
}

describe("acesso", () => {
    it("é só do mestre, mesmo para quem tem `*`, e campanha arquivada só consulta", async () => {
        const attempts: [string, string, unknown?][] = [["", "GET"], ["analyze", "POST", {}], ["auto", "POST", { auto: false }], ["matches", "POST", { action: "clear", factId: "x" }], ["verdicts", "POST", { key: "x", verdict: null }]]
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
        await read(api("nada"), 404)
        await MemberModel.updateOne({ campaignId: world.id, userId: U.A }, { $set: { status: "left" } })
        await read(api("", "GET", undefined, { as: U.A }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load()).toMatchObject({ canEdit: false, divergences: [] })
        expect((await analyze(409)).code).toBe("ARCHIVED")
        expect(ai.generate).not.toHaveBeenCalled()
    })
})

describe("regras na leitura", () => {
    it("uma alteração confirmada aponta origem e efeito; o que não tem registro não vira omissão", async () => {
        const id = await play()
        await told(id, "happened", "Portão")
        await told(id, "skipped", "Emboscada de Brakka", { evidence: [{ id: "e1", at: 42_000, lineId: "l1" }] as never })
        const dto = await load()
        expect(row(dto, "omission")).toMatchObject({ title: "Emboscada de Brakka", nightId: id, confidence: "sure", by: "rule", sources: [{ playId: id, at: 42_000 }] })
        expect(row(dto, "invalidation")).toMatchObject({ title: "Rendição", impact: "review" })
        await items().deleteMany({})
        await told(id, "happened", "Portão")
        await plays().updateOne({ _id: id }, { $set: { "closing.finished": true } })
        const silent = await load()
        expect(silent.divergences).toEqual([])
        expect(silent.states[P("Emboscada de Brakka")]).toBe("unknown")
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("proposta ainda não aprovada não conta", async () => {
        await told(await play(), "skipped", "Emboscada de Brakka", { status: "pending" as never })
        expect((await load()).divergences).toEqual([])
    })

    it("o acontecimento desmarcado ou excluído no diário deixa de contar, e a IA é avisada", async () => {
        const id = await play()
        const entry = await addEntry({ kind: "event", title: "Rendição", happened: true })
        await told(id, "happened", "Rendição", { applied: { entryId: entry.id, revision: 1, at: T } as never })
        expect(row(await load(), "anticipation")).toBeTruthy()
        const { revision } = await happen(entry.id, entry.revision, false)
        const off = await load()
        expect(row(off, "anticipation")).toBeUndefined()
        expect(off.run.state).toBe("waiting")

        await divergenceRuns().deleteMany({})
        await editEntry(entry.id, revision, { kind: "event", title: "Rendição", happened: true })
        const on = await load()
        expect(row(on, "anticipation")).toBeTruthy()
        expect(on.run.state).toBe("waiting")

        await divergenceRuns().deleteMany({})
        // Mudar só o texto não muda o fato, e uma entrada que não conta fato nenhum não interessa.
        await editEntry(entry.id, revision + 1, { kind: "event", title: "Rendição", body: "Outro texto.", happened: true })
        const loose = await addEntry({ kind: "event", title: "Festa", happened: true })
        await happen(loose.id, loose.revision, false)
        expect(await divergenceRuns().countDocuments({})).toBe(0)
        await read(journal(`entries/${entry.id}`, "DELETE", undefined, { rev: revision + 2 }))
        const gone = await load()
        expect(row(gone, "anticipation")).toBeUndefined()
        expect(gone.run.state).toBe("waiting")
    })

    it("a situação que mudou numa sessão vira mudança do mundo, com as duas pontas", async () => {
        const id = await play()
        const entry = await addEntry({ kind: "npc", title: "Brakka" })
        const doc = (await JournalEntries.findById(entry.id).lean())!
        const layer = (status: string) => ({ kind: "npc", draft: { ...doc.draft, status }, visibility: { mode: "master", memberIds: [] } })
        await JournalMoments.collection.insertOne({ campaignId: world.id, entryId: entry.id, session: id, startedAt: T, closed: true, readers: [], now: layer("dead"), before: layer("alive") } as never)
        const found = row(await load(), "world", "Brakka")!
        expect(found).toMatchObject({ entryId: entry.id, nightId: id, sources: [{ playId: id, entryId: entry.id }] })
        expect(found.cause).toMatch(/Situação, de .+ para .+/)
    })

    it("trocar a sessão do plano depois de encerrar não troca o plano daquela noite", async () => {
        const id = await play()
        await told(id, "happened", "Rendição")
        // Depois do jogo, a cena vai para a sessão que já passou, e a partida é ligada a outra sessão e de volta.
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].parentId": ONE }, $inc: { revision: 1 } }, { arrayFilters: [{ "node.id": P("Rendição") }] })
        for (const sessionId of [P("Noite 2"), ONE]) await read(playApi(`${id}/plan`, "POST", { sessionId }))
        expect((await plays().findOne({ _id: id }))!.versions).toHaveLength(3)
        expect((await load()).nights[0]).toMatchObject({ approximate: false })
        expect(row(await load(), "anticipation")).toMatchObject({ title: "Rendição" })
    })

    it("a partida compara com o plano que usou, e não com o de agora", async () => {
        const id = await play()
        await told(id, "happened", "Rendição")
        expect((await load()).nights[0]).toMatchObject({ approximate: false })
        expect(row(await load(), "anticipation")).toMatchObject({ title: "Rendição" })
        // A cópia que a partida guardou deixou de existir: a comparação segue, dizendo que é aproximada.
        await plays().updateOne({ _id: id }, { $unset: { "versions.0.plan": 1 } } as never)
        expect((await load()).nights[0]).toMatchObject({ approximate: true })
    })
})

describe("leitura da IA", () => {
    it("liga o improviso ao plano e vê a contradição, sem nunca afirmar com certeza nem tocar no plano", async () => {
        const id = await play()
        await told(id, "improvised", BRAKKA)
        const before = JSON.stringify(await CampaignPlans.findOne({ campaignId: world.id }).lean())
        linkBrakka()
        expect((await load()).run).toMatchObject({ state: "idle", pending: true })
        expect((await analyze()).run).toMatchObject({ state: "running" })
        await sweep()
        const dto = await load()
        expect(dto.run).toMatchObject({ state: "ready", pending: false, planChanged: false, failure: null })
        expect(row(dto, "substitution")).toMatchObject({ title: "Emboscada de Brakka", by: "ai", confidence: "likely" })
        expect(row(dto, "invalidation")).toMatchObject({ title: "Rendição", by: "ai", confidence: "likely", effect: "A cena supõe Brakka como inimigo." })
        expect(row(dto, "invalidation")!.uncertainties).not.toEqual([])
        expect(JSON.stringify(await CampaignPlans.findOne({ campaignId: world.id }).lean())).toBe(before)
        expect(ai.generate.mock.calls[0]![0]).toMatchObject({ consumption: { origin: "campaign-divergences" }, endUser: U.gm })
        // O aviso leva só a campanha, e a auditoria, nenhum texto.
        const events = publish.mock.calls.filter(([, name]) => name === "campaigns.divergences.changed")
        expect(events.length).toBeGreaterThan(0)
        for (const [channels, , payload] of events) expect([channels, payload]).toEqual([[`private-campaigns-u-${U.gm}`].map(() => expect.stringContaining(U.gm)), { campaignId: world.id }])
        expect(JSON.stringify(audit.mock.calls)).not.toContain("Brakka")
    })

    it("descarta código que não existe e não lê de novo o que já foi pago", async () => {
        await told(await play(), "improvised", BRAKKA)
        ai.answers = { match: () => ({ links: [{ fact: "F9", item: "P1", way: "is", confidence: "likely", why: "x" }, { fact: "F1", item: "P999", way: "is", confidence: "likely", why: "x" }] }) }
        await analyze()
        await sweep()
        expect(await divergenceReadings().countDocuments({})).toBe(0)
        const paid = calls().length
        await analyze()
        await sweep()
        expect((await load()).run.state).toBe("ready")
        expect(calls()).toHaveLength(paid)
    })

    it("a leitura perde a base quando o fato muda, e volta a ficar pendente", async () => {
        const id = await play()
        const item = await told(id, "improvised", BRAKKA)
        linkBrakka()
        await analyze()
        await sweep()
        await items().updateOne({ _id: item }, { $set: { edit: { text: "Brakka fugiu." } } })
        const dto = await load()
        expect(row(dto, "substitution")).toBeUndefined()
        expect(dto.run.pending).toBe(true)
        await items().updateOne({ _id: item }, { $set: { status: "rejected" } })
        expect((await load()).divergences).toEqual([])
    })

    it("reescrever o item do plano tira a leitura que falava dele, até a IA ler de novo", async () => {
        await told(await play(), "improvised", BRAKKA)
        linkBrakka()
        await analyze()
        await sweep()
        const rewrite = async (title: string, summary: string) => {
            await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].summary": summary } }, { arrayFilters: [{ "node.id": P(title) }] })
            return load()
        }
        const dto = await rewrite("Rendição", "Agora Brakka ajuda o grupo.")
        expect(row(dto, "invalidation")).toBeUndefined()
        // A que fala de outro item continua valendo.
        expect(row(dto, "substitution")).toBeTruthy()
        expect(dto.run.planChanged).toBe(true)
        expect(row(await rewrite("Emboscada de Brakka", "Brakka só observa."), "substitution")).toBeUndefined()
        await analyze()
        await sweep()
        expect((await load()).run).toMatchObject({ state: "ready", planChanged: false })
        expect(row(await load(), "invalidation")).toBeTruthy()
    })

    it("o que a IA leu em volta do item também conta: o resumo do capítulo, nos efeitos, e o nome dos lugares", async () => {
        await told(await play(), "improvised", BRAKKA)
        linkBrakka()
        await analyze()
        await sweep()
        const edit = async (title: string, changes: Record<string, string>) => {
            await CampaignPlans.updateOne({ campaignId: world.id }, { $set: Object.fromEntries(Object.entries(changes).map(([key, value]) => [`nodes.$[node].${key}`, value])) }, { arrayFilters: [{ "node.id": P(title) }] })
            return load()
        }
        expect(row(await load(), "invalidation")).toBeTruthy()
        const guided = await edit("A guerra", { summary: "Outro inimigo comanda o encontro, e Brakka ajuda o grupo." })
        expect(row(guided, "invalidation")).toBeUndefined()
        expect(guided.run.planChanged).toBe(true)
        // A ligação não recebeu o resumo de nenhum capítulo, só o nome dos lugares.
        expect(row(await edit("A cripta", { summary: "Tudo mudou aqui." }), "substitution")).toBeTruthy()
        expect(row(await edit("A cripta", { title: "A cripta vazia" }), "substitution")).toBeUndefined()
        await analyze()
        await sweep()
        expect(row(await load(), "invalidation")).toBeTruthy()
        expect(row(await load(), "substitution")).toBeTruthy()
    })

    it("mostra o que cada etapa consumiu, nesta análise e na campanha toda", async () => {
        await told(await play(), "improvised", BRAKKA)
        await analyze()
        const { round } = (await divergenceRuns().findOne({ _id: world.id }))!
        const paid = (at: number, stage: string, n: number, usd: number | null) => ({ origin: "campaign-divergences", subject: world.id, dedupKey: `divergences:${world.id}:${at}:divergence-${stage}:${n}:x`, provider: "openai", model: "m", ...(usd === null ? {} : { costUsd: usd }), createdAt: new Date() })
        await AiConsumption.collection.insertMany([paid(round, "match", 1, 0.25), paid(round, "effects", 2, 0.5), paid(round, "effects", 3, 0.5), paid(round - 1, "match", 4, null)] as never)
        const { run } = await load()
        expect(run.round).toEqual({ usd: 1.25, calls: 3, stages: { match: { usd: 0.25, calls: 1 }, effects: { usd: 1, calls: 2 } } })
        // Uma chamada sem preço deixa a soma sem valor, nunca menor do que foi.
        expect(run.cost).toMatchObject({ usd: null, calls: 4, stages: { match: { usd: null, calls: 2 }, effects: { usd: 1, calls: 2 } } })
        await sweep()
        expect(ai.generate.mock.calls.map(([call]) => call.consumptionKey.split(":").slice(0, 4))).toEqual([["divergences", world.id, String(round), "divergence-match"], ["divergences", world.id, String(round), "divergence-effects"], ["divergences", world.id, String(round), "divergence-effects"]].slice(0, calls().length))
    })

    it("uma etapa que falha deixa a outra valendo, e tentar de novo não paga a primeira outra vez", async () => {
        await told(await play(), "improvised", BRAKKA)
        linkBrakka()
        ai.before = (stage) => {
            if (stage === "effects") throw new Error("503")
        }
        await analyze()
        for (let i = 0; i < 3; i++) await sweep()
        const dto = await load()
        expect(dto.run).toMatchObject({ state: "failed", failure: expect.any(String) })
        expect(row(dto, "substitution")).toBeTruthy()
        ai.before = null
        const matches = promptsOf("match").length
        await analyze()
        await sweep()
        expect((await load()).run.state).toBe("ready")
        expect(promptsOf("match")).toHaveLength(matches)
    })

    it("retoma a análise que o reinício deixou pela metade", async () => {
        await told(await play(), "improvised", BRAKKA)
        await analyze()
        await divergenceRuns().updateOne({ _id: world.id }, { $set: { claim: "morto", until: Date.now() - 1, next: 0 } })
        expect(await recoverDivergences()).toBe(1)
        await vi.waitFor(async () => expect((await divergenceRuns().findOne({ _id: world.id }))?.state).toBe("ready"))
        expect(await recoverDivergences()).toBe(0)
    })

    it("sem agente, o pedido do mestre falha com motivo e as regras continuam", async () => {
        const id = await play()
        await told(id, "skipped", "Emboscada de Brakka")
        await told(id, "improvised", BRAKKA)
        agent.available = false
        await analyze()
        await sweep()
        const dto = await load()
        expect(dto.run).toMatchObject({ state: "failed", failure: "unavailable", available: false })
        expect(row(dto, "omission")).toBeTruthy()
    })
})

describe("quando a IA lê sozinha", () => {
    it("espera os fatos pararem de mudar, lê uma vez e não repete sem novidade", async () => {
        await told(await play(), "improvised", BRAKKA)
        await factsChanged(world.id, U.gm)
        await factsChanged(world.id, U.gm)
        expect((await load()).run.state).toBe("waiting")
        await sweepDivergences({ schedule: false })
        expect(ai.generate).not.toHaveBeenCalled()
        await sweep()
        const paid = calls().length
        expect(paid).toBeGreaterThan(0)
        await factsChanged(world.id, U.gm)
        await sweep()
        expect((await load()).run.state).toBe("ready")
        expect(calls()).toHaveLength(paid)
    })

    it("revisar um item agenda a leitura; mudar só quem vê, não", async () => {
        const id = await play()
        const item = await told(id, "improvised", BRAKKA)
        await reviewItems(world.id, U.gm, id, { kind: "visibility", operation: op(), items: [{ id: item, revision: 1 }], visibility: { mode: "party", memberIds: [] } })
        expect(await divergenceRuns().countDocuments({})).toBe(0)
        await reviewItems(world.id, U.gm, id, { kind: "reopen", operation: op(), items: [{ id: item, revision: 2 }] })
        expect((await load()).run.state).toBe("waiting")
    })

    it("desligada, só lê a pedido; campanha arquivada ou acesso perdido não gasta", async () => {
        await told(await play(), "improvised", BRAKKA)
        await post("auto", { auto: false }, 0)
        await factsChanged(world.id, U.gm)
        expect((await load()).run).toMatchObject({ state: "idle", auto: false })
        await post("auto", { auto: true }, (await load()).run.revision)
        await factsChanged(world.id, U.gm)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await sweep()
        expect((await load()).run.state).toBe("idle")
        expect(ai.generate).not.toHaveBeenCalled()
    })
})

describe("decisões do mestre", () => {
    it("corrige a ligação, sobrevive a uma nova leitura e avisa quando o fato muda", async () => {
        const item = await told(await play(), "improvised", BRAKKA)
        linkBrakka()
        await analyze()
        await sweep()
        const factId = `item:${item}`
        await post("matches", { action: "set", factId, unitId: null }, 0)
        expect(row(await load(), "substitution")).toBeUndefined()
        await analyze()
        await sweep()
        const dto = await load()
        expect(row(dto, "substitution")).toBeUndefined()
        expect(dto.matches.find((match) => match.factId === factId)).toMatchObject({ by: "master", unitId: null, changed: false, revision: 1 })
        await items().updateOne({ _id: item }, { $set: { edit: { text: "Brakka fugiu." } } })
        expect((await load()).matches.find((match) => match.factId === factId)).toMatchObject({ by: "master", changed: true })
        // Desfeita, volta a valer o que a revisão diz.
        await post("matches", { action: "clear", factId }, 1)
        expect((await load()).matches.find((match) => match.factId === factId)!.by).not.toBe("master")
    })

    it("a substituição confirmada continua mesmo que o item ou a situação saia do plano", async () => {
        const situation = randomUUID()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].brief": [{ id: situation, section: "situation", title: "O cerco", text: "Brakka cerca a cripta.", entryId: null, ways: [], requires: [] }] } }, { arrayFilters: [{ "node.id": P("A cripta") }] })
        const factId = `item:${await told(await play(), "improvised", BRAKKA)}`
        const title = async (unitId: string, revision: number) => {
            await post("matches", { action: "set", factId, unitId, way: "replaces" }, revision)
            return row(await load(), "substitution")?.title
        }
        expect(await title(situation, 0)).toBe("O cerco")
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[].brief": [] } })
        expect(row(await load(), "substitution")).toMatchObject({ title: "O cerco", by: "master", affected: [] })
        expect(await title(P("Emboscada de Brakka"), 1)).toBe("Emboscada de Brakka")
        await CampaignPlans.updateOne({ campaignId: world.id }, { $pull: { nodes: { id: P("Emboscada de Brakka") } }, $set: { paths: [] } } as never)
        const dto = await load()
        expect(row(dto, "substitution")).toMatchObject({ title: "Emboscada de Brakka", by: "master" })
        expect(row(dto, "branch")).toBeUndefined()
    })

    it("descartar tira da conta, desfazer devolve, e a revisão vista precisa ser a de agora", async () => {
        await told(await play(), "skipped", "Emboscada de Brakka")
        const { key } = row(await load(), "omission")!
        const operation = op()
        await post("verdicts", { key, verdict: "dismissed" }, 0, 200, { operation })
        // O mesmo pedido repetido não muda nada.
        await post("verdicts", { key, verdict: "dismissed" }, 0, 200, { operation })
        expect(row(await load(), "omission")).toMatchObject({ verdict: "dismissed", revision: 1 })
        expect((await post("verdicts", { key, verdict: null }, 0, 409)).code).toBe("REVISION_CONFLICT")
        await post("verdicts", { key, verdict: null }, 1)
        expect(row(await load(), "omission")).toMatchObject({ verdict: null, revision: 2 })
    })

    it("recusa o que não existe mais, e uma mudança do mundo não é um caminho alternativo", async () => {
        const item = await told(await play(), "improvised", BRAKKA)
        expect((await post("matches", { action: "set", factId: `item:${item}`, unitId: randomUUID() }, 0, 409)).code).toBe("GONE")
        expect((await post("matches", { action: "clear", factId: "item:nada" }, 0, 409)).code).toBe("GONE")
        expect((await post("verdicts", { key: "omission:nada", verdict: "dismissed" }, 0, 409)).code).toBe("GONE")
        await post("verdicts", { key: "x", verdict: "talvez" }, 0, 400)
        const { key } = row(await load(), "branch")!
        await post("verdicts", { key, verdict: "accepted" }, 0)
        expect(row(await load(), "branch")).toMatchObject({ verdict: "accepted" })
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(async () => {
        fresh()
        linkBrakka()
    })
    const improvise = async () => told(await play(), "improvised", BRAKKA)
    const run = async () => {
        await analyze()
        await sweep()
    }

    it("a divergência nova conta uma vez, e reanalisar igual conta zero", async () => {
        await improvise()
        await run()
        expect(results("divergence.run")).toEqual({ ok: 1 })
        expect(preparation("items_total")).toEqual({ "divergence/new": 1 })
        await run()
        expect(results("divergence.run")).toEqual({ ok: 2 })
        expect(preparation("items_total")).toEqual({ "divergence/new": 1 })
        // Só a que não estava na leitura anterior.
        const before = ai.answers.effects!
        ai.answers.effects = (prompt) => ({ effects: [...(before(prompt) as { effects: object[] }).effects, { fact: factCode(prompt, BRAKKA), item: itemCode(prompt, "Noite 2"), contradicts: false, confidence: "likely", why: "A sessão conta com a luta." }] })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[node].summary": "Outro resumo." } }, { arrayFilters: [{ "node.id": P("Rendição") }] })
        await run()
        expect(await divergenceReadings().countDocuments({ kind: "effect" })).toBe(2)
        expect(preparation("items_total")).toEqual({ "divergence/new": 2 })
    })

    it("quem perdeu a posse antes de gravar não conta nada", async () => {
        await improvise()
        await analyze()
        ai.before = async (stage) => {
            if (stage === "effects") await divergenceRuns().updateMany({}, { $inc: { generation: 1 } })
        }
        await sweep()
        expect([preparation("operations_total"), preparation("items_total")]).toEqual([{}, {}])
    })

    it("a automática não conta a espera programada, e a rodada sem trabalho não conta", async () => {
        await improvise()
        await factsChanged(world.id, U.gm)
        const now = Date.now()
        await divergenceRuns().updateMany({}, { $set: { startedAt: now - 600_000, next: now - 2000 } })
        await sweepDivergences({ schedule: false })
        expect(results("divergence.run")).toEqual({ ok: 1 })
        const waited = preparation("wait_seconds_sum")["divergence.run"]!
        expect(waited).toBeGreaterThanOrEqual(2)
        expect(waited).toBeLessThan(300)
        await factsChanged(world.id, U.gm)
        await sweep()
        expect((await load()).run.state).toBe("ready")
        expect(results("divergence.run")).toEqual({ ok: 1 })
        expect(preparation("wait_seconds_count")).toEqual({ "divergence.run": 1 })
    })

    it("só a última tentativa encerra, e pedir de novo é outra medição", async () => {
        await improvise()
        ai.before = () => {
            throw new Error("503")
        }
        await run()
        expect(results("divergence.run")).toEqual({})
        for (let i = 0; i < 4; i++) await sweep()
        expect(results("divergence.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "divergence.run/provider": 1 })
        expect(preparation("resumes_total")).toEqual({ "divergence.run/automatic": 1 })
        await divergenceRuns().updateMany({}, { $set: { "metered.at": Date.now() - 7_200_000 } })
        ai.before = null
        await run()
        expect(results("divergence.run")).toEqual({ error: 1, ok: 1 })
        expect(preparation("operation_duration_seconds_sum")["divergence.run"]).toBeLessThan(3600)
    })

    it("a que caiu no meio é retomada e continua a mesma conta", async () => {
        await improvise()
        await analyze()
        const { round } = (await divergenceRuns().findOne({}))!
        await divergenceRuns().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, metered: { round, at: Date.now() - 600_000 } } })
        await sweep()
        expect(results("divergence.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "divergence.run/interrupted": 1 })
        expect(preparation("operation_duration_seconds_sum")["divergence.run"]).toBeGreaterThanOrEqual(600)
    })

    it("a decisão conta uma vez por pedido, e só é sobre a IA quando ela tinha proposto", async () => {
        const id = await play()
        const factId = `item:${await told(id, "improvised", BRAKKA)}`
        await told(id, "skipped", "Portão")
        await run()
        const operation = op()
        const { key } = row(await load(), "invalidation", "Rendição")!
        for (let i = 0; i < 2; i++) await post("verdicts", { key, verdict: "dismissed" }, 0, 200, { operation })
        expect([results("divergence.review"), preparation("suggestions_total")]).toEqual([{ ok: 1 }, { "divergence/discarded": 1 }])
        await post("verdicts", { key, verdict: null }, 1)
        await post("verdicts", { key: row(await load(), "omission", "Portão")!.key, verdict: "dismissed" }, 0)
        expect(preparation("suggestions_total")).toEqual({ "divergence/discarded": 1 })
        await post("verdicts", { key, verdict: "accepted" }, 0, 409)
        await post("matches", { action: "clear", factId: "item:nada" }, 0, 409)
        expect(results("divergence.review")).toEqual({ ok: 3, conflict: 2 })

        const unitId = P("Emboscada de Brakka")
        await post("matches", { action: "set", factId, unitId, way: "replaces" }, 0)
        await post("matches", { action: "clear", factId }, 1)
        await post("matches", { action: "set", factId, unitId, way: "is" }, 2)
        await post("matches", { action: "clear", factId }, 3)
        await post("matches", { action: "set", factId, unitId: null }, 4)
        // Trocar o que o próprio mestre já tinha dito não é responder à IA.
        await post("matches", { action: "set", factId, unitId, way: "is" }, 5)
        expect(preparation("suggestions_total")).toEqual({ "divergence/accepted": 1, "divergence/adjusted": 1, "divergence/discarded": 2 })
    })

    it("desligada, analisa igual, sem gravar nem ler nada a mais", async () => {
        telemetry.configure({ enabled: false })
        await improvise()
        const find = vi.spyOn(divergenceReadings(), "find")
        await run()
        expect(find).toHaveBeenCalled()
        expect(find.mock.calls.filter(([filter]) => (filter as { kind?: string } | undefined)?.kind)).toEqual([])
        find.mockRestore()
        expect((await load()).run.state).toBe("ready")
        expect((await divergenceRuns().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })

    it("nenhum texto do plano, da IA ou da história sai na coleta", async () => {
        await improvise()
        await run()
        await post("verdicts", { key: row(await load(), "invalidation")!.key, verdict: "dismissed" }, 0)
        expect(telemetry.render()).not.toMatch(new RegExp(`Brakka|Rendição|trégua|inimigo|${world.id}|${U.gm}`))
    })
})
